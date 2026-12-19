// pages/api/admin/forwarded.js
import { requireRole, getDb } from "../../../lib/api-helpers.js";
import { getCache, setCache } from "../../../lib/redis.js";

async function handler(req, res) {
  try {
    const {
      q = "",
      status = "",
      company = "",
      page = 1,
      limit = 20,
    } = req.query;

    const cacheKey = `admin:calls:v2:${q}:${status}:${company}:${page}:${limit}`;
    const cachedData = await getCache(cacheKey);
    if (cachedData) {
      res.setHeader("X-Cache", "HIT");
      return res.json(cachedData);
    }

    const db = await getDb();
    const baseMatch = {};

    // 🔍 SEARCH
    if (q) {
      baseMatch.$or = [
        { clientName: { $regex: q, $options: "i" } },
        { phone: { $regex: q, $options: "i" } },
        { address: { $regex: q, $options: "i" } },
        { techName: { $regex: q, $options: "i" } },
      ];
    }

    // 🟦 STATUS FILTER
    if (status) baseMatch.status = status;

    const match = { ...baseMatch };

    // 🏢 COMPANY FILTER (CHIMNEY_SOLUTIONS / TKS)
    const chimneyRegex = /^CHIMNEY[_\s]?SOLUTIONS$/i;
    const tksRegex = /^TKS$/i;
    if (company === "CHIMNEY_SOLUTIONS") {
      match.chooseCall = { $regex: chimneyRegex };
    } else if (company === "TKS") {
      match.chooseCall = { $regex: tksRegex };
    }

    const coll = db.collection("forwarded_calls");
    const skipCount = (Number(page) - 1) * Number(limit);

    // Parallel count, company breakdown & find slice
    const [total, allCount, chimneyCount, tksCount, items] = await Promise.all([
      coll.countDocuments(match),
      coll.countDocuments(baseMatch),
      coll.countDocuments({ ...baseMatch, chooseCall: { $regex: chimneyRegex } }),
      coll.countDocuments({ ...baseMatch, chooseCall: { $regex: tksRegex } }),
      coll
        .find(match)
        .sort({ createdAt: -1 })
        .skip(skipCount)
        .limit(Number(limit))
        .toArray(),
    ]);

    const hasMore = Number(page) * Number(limit) < total;

    const result = {
      success: true,
      total,
      hasMore,
      companyCounts: {
        all: allCount,
        chimney: chimneyCount,
        tks: tksCount,
      },
      items: items.map((x, idx) => ({
        ...x,
        _id: x._id.toString(),
        srNo: total - (skipCount + idx),
      })),
    };

    await setCache(cacheKey, result, 60);
    res.setHeader("X-Cache", "MISS");
    return res.json(result);

  } catch (err) {
    console.error("API ERROR:", err);
    return res.status(500).json({ error: "Server error" });
  }
}

export default requireRole("admin")(handler);
