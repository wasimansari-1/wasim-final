import { ObjectId } from "mongodb";
import { getDb, getUser } from "../../../../lib/api-helpers";
import { delPattern } from "../../../../lib/redis";

export default async function handler(req, res) {
  try {
    // ✅ Only ADMIN allowed
    const user = getUser(req);
    if (!user || user.role !== "admin") {
      return res.status(401).json({ error: "Unauthorized: admin role required" });
    }

    const {
      query: { id },
      method,
    } = req;

    if (!id || !ObjectId.isValid(id)) {
      return res.status(400).json({ error: "Invalid payment id" });
    }

    const db = await getDb();
    const paymentsCol = db.collection("payments");

    if (method === "DELETE") {
      // 🔍 Check payment exists
      const payment = await paymentsCol.findOne({ _id: new ObjectId(id) });

      if (!payment) {
        return res.status(404).json({ error: "Payment not found" });
      }

      const qIndex = req.query.callIndex ?? req.body?.callIndex;
      const qCallId = req.query.callId ?? req.body?.callId;
      const isSingleDelete = qIndex !== undefined || qCallId !== undefined;

      if (isSingleDelete) {
        const calls = Array.isArray(payment.calls) ? payment.calls : [];
        let targetIndex = -1;

        if (qIndex !== undefined && qIndex !== null && !isNaN(Number(qIndex))) {
          const idx = Number(qIndex);
          if (idx >= 0 && idx < calls.length) {
            targetIndex = idx;
          }
        }

        if (targetIndex === -1 && qCallId) {
          targetIndex = calls.findIndex((c) => String(c.callId) === String(qCallId));
        }

        if (targetIndex === -1) {
          return res.status(400).json({ error: "Target call not found in this payment" });
        }

        const targetCall = calls[targetIndex];
        const remainingCalls = calls.filter((_, idx) => idx !== targetIndex);

        // If no calls left, delete the whole payment document
        if (remainingCalls.length === 0) {
          await paymentsCol.deleteOne({ _id: new ObjectId(id) });
        } else {
          // Recompute sums
          const newOnlineAmount = remainingCalls.reduce(
            (sum, c) => sum + Number(c.onlineAmount || 0),
            0
          );
          const newCashAmount = remainingCalls.reduce(
            (sum, c) => sum + Number(c.cashAmount || 0),
            0
          );
          const newTotalAmount = newOnlineAmount + newCashAmount;

          await paymentsCol.updateOne(
            { _id: new ObjectId(id) },
            {
              $set: {
                calls: remainingCalls,
                onlineAmount: newOnlineAmount,
                cashAmount: newCashAmount,
                totalAmount: newTotalAmount,
              },
            }
          );
        }

        // Revert call in forwarded_calls if callId exists
        if (targetCall.callId) {
          const callsCol = db.collection("forwarded_calls");
          const callFilter = ObjectId.isValid(targetCall.callId)
            ? { _id: new ObjectId(targetCall.callId) }
            : { _id: targetCall.callId };

          await callsCol
            .updateOne(callFilter, {
              $set: { paymentStatus: "Pending" },
              $unset: { paymentRef: "", paymentAt: "" },
              $pull: { payments: { paymentId: String(payment._id) } },
            })
            .catch(() => {});
        }

        // 📝 Archive into deleted_payments collection
        try {
          await db.collection("deleted_payments").insertOne({
            deleteType: "single_call",
            paymentId: String(payment._id),
            techUsername: payment.techUsername || "",
            receiver: payment.receiver || "",
            mode: payment.mode || "",
            deletedCall: {
              callId: targetCall.callId || null,
              clientName: targetCall.clientName || "",
              phone: targetCall.phone || "",
              address: targetCall.address || "",
              type: targetCall.type || "",
              price: Number(targetCall.price || 0),
              onlineAmount: Number(targetCall.onlineAmount || 0),
              cashAmount: Number(targetCall.cashAmount || 0),
            },
            deletedAmounts: {
              online: Number(targetCall.onlineAmount || 0),
              cash: Number(targetCall.cashAmount || 0),
              total: Number(targetCall.onlineAmount || 0) + Number(targetCall.cashAmount || 0),
            },
            remainingCallsCount: remainingCalls.length,
            deletedBy: {
              username: user?.username || user?.name || "admin",
              role: user?.role || "admin",
            },
            deletedAt: new Date(),
            originalCreatedAt: payment.createdAt || null,
          });
        } catch (logErr) {
          console.error("Failed to write deleted_payments log:", logErr);
        }

        // Invalidate Redis caches
        await Promise.all([
          delPattern("admin:payments:*").catch(() => {}),
          delPattern("tech:payment-check:*").catch(() => {}),
          delPattern("tech:calls:*").catch(() => {}),
          delPattern("admin:summary:*").catch(() => {}),
        ]);

        if (remainingCalls.length === 0) {
          return res.status(200).json({
            success: true,
            deletedWholePayment: true,
            message: "Payment deleted successfully",
          });
        }

        const finalOnline = remainingCalls.reduce(
          (sum, c) => sum + Number(c.onlineAmount || 0),
          0
        );
        const finalCash = remainingCalls.reduce(
          (sum, c) => sum + Number(c.cashAmount || 0),
          0
        );

        return res.status(200).json({
          success: true,
          deletedWholePayment: false,
          updatedPayment: {
            ...payment,
            _id: payment._id.toString(),
            calls: remainingCalls,
            onlineAmount: finalOnline,
            cashAmount: finalCash,
            totalAmount: finalOnline + finalCash,
          },
          message: "Single call payment deleted successfully",
        });
      }

      // ❌ Delete whole payment
      await paymentsCol.deleteOne({ _id: new ObjectId(id) });

      // 📝 Archive into deleted_payments collection
      try {
        await db.collection("deleted_payments").insertOne({
          deleteType: "whole_payment",
          paymentId: String(payment._id),
          techUsername: payment.techUsername || "",
          receiver: payment.receiver || "",
          mode: payment.mode || "",
          deletedCalls: Array.isArray(payment.calls) ? payment.calls : [],
          deletedAmounts: {
            online: Number(payment.onlineAmount || 0),
            cash: Number(payment.cashAmount || 0),
            total: Number(payment.onlineAmount || 0) + Number(payment.cashAmount || 0),
          },
          callsCount: Array.isArray(payment.calls) ? payment.calls.length : 0,
          deletedBy: {
            username: user?.username || user?.name || "admin",
            role: user?.role || "admin",
          },
          deletedAt: new Date(),
          originalCreatedAt: payment.createdAt || null,
        });
      } catch (logErr) {
        console.error("Failed to write deleted_payments log:", logErr);
      }

      if (Array.isArray(payment.calls)) {
        const callsCol = db.collection("forwarded_calls");
        for (const c of payment.calls) {
          if (c.callId) {
            const callFilter = ObjectId.isValid(c.callId)
              ? { _id: new ObjectId(c.callId) }
              : { _id: c.callId };

            await callsCol
              .updateOne(callFilter, {
                $set: { paymentStatus: "Pending" },
                $unset: { paymentRef: "", paymentAt: "" },
                $pull: { payments: { paymentId: String(payment._id) } },
              })
              .catch(() => {});
          }
        }
      }

      // Invalidate Redis caches
      await Promise.all([
        delPattern("admin:payments:*").catch(() => {}),
        delPattern("tech:payment-check:*").catch(() => {}),
        delPattern("tech:calls:*").catch(() => {}),
        delPattern("admin:summary:*").catch(() => {}),
      ]);

      return res.status(200).json({
        success: true,
        deletedWholePayment: true,
        message: "Payment deleted successfully",
      });
    }

    // ❌ Method not allowed
    res.setHeader("Allow", ["DELETE"]);
    return res.status(405).json({ error: `Method ${method} not allowed` });

  } catch (err) {
    console.error("DELETE PAYMENT ERROR:", err);
    return res.status(500).json({
      error: "Internal server error",
    });
  }
}
