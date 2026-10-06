// pages/api/admin/deleted-payments.js
import { requireRole, getDb } from "../../../lib/api-helpers.js";

async function handler(req, res, user) {
  try {
    if (req.method !== "GET") {
      res.setHeader("Allow", ["GET"]);
      return res.status(405).json({ success: false, error: "Method not allowed" });
    }

    const db = await getDb();
    const deletedCol = db.collection("deleted_payments");

    const items = await deletedCol
      .find({})
      .sort({ deletedAt: -1 })
      .limit(300)
      .toArray();

    return res.status(200).json({
      success: true,
      items: items.map((x) => ({
        ...x,
        _id: x._id.toString(),
      })),
      count: items.length,
    });
  } catch (err) {
    console.error("Fetch deleted payments history error:", err);
    return res.status(500).json({ success: false, error: "Server error" });
  }
}

export default requireRole("admin")(handler);
