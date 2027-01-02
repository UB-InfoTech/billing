const Profile = require("../models/Profile");
const Order = require("../models/Order2");

/**
 * Atomically reserve the next invoice number for a business account.
 * Gaps are intentionally allowed when a later invoice operation fails.
 */
async function nextOrderNumber(uid) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const profile = await Profile.findOneAndUpdate(
      { createdBy: String(uid) },
      [{
        $set: {
          billNoSequence: {
            $add: [
              { $max: [{ $ifNull: ["$billNoSequence", 0] }, 1] },
              1
            ]
          },
          billNoPrefix: { $ifNull: ["$billNoPrefix", "INV-"] },
          billNoSuffix: { $ifNull: ["$billNoSuffix", ""] },
          createdBy: String(uid)
        }
      }],
      { new: true, upsert: true, returnDocument: "after" }
    );
    const sequence = Math.max(1, Number(profile.billNoSequence || 2) - 1);
    const number = String(profile.billNoPrefix || "INV-") +
      String(sequence).padStart(5, "0") +
      String(profile.billNoSuffix || "");
    if (!(await Order.exists({ createdBy: uid, orderNumber: number }))) return number;
  }
  throw new Error("Unable to reserve a unique invoice number. Check the bill numbering settings.");
}

module.exports = { nextOrderNumber };
