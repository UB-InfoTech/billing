const mongoose = require("mongoose");
const Client = require("../models/Client");
const CustomerWalletMutation = require("../models/CustomerWalletMutation");

function buildArchiveOperations(client) {
  const clientId = client?._id;
  const createdBy = client?.createdBy;
  if (!mongoose.isValidObjectId(clientId) || !mongoose.isValidObjectId(createdBy)) return [];

  const events = Array.isArray(client.creditBalanceMutationHistory)
    ? client.creditBalanceMutationHistory
    : [];
  const compensated = new Set((client.creditBalanceCompensatedOperationIds || []).map(String));
  for (const event of events) {
    if (event?.action === "compensate" && event.compensatesOperationId) {
      compensated.add(String(event.compensatesOperationId));
    }
  }

  const operations = events.flatMap(event => {
    const operationId = String(event?.operationId || "").trim();
    const requestId = String(event?.requestId || "").trim();
    if (!operationId || !requestId || !mongoose.isValidObjectId(event?.invoiceId)) return [];

    const eventStatus = compensated.has(operationId)
      || event.action === "compensate"
      || event.status === "compensated"
      ? "compensated"
      : "applied";
    const record = {
      createdBy,
      clientId,
      operationId,
      requestId,
      invoiceId: event.invoiceId,
      creditNoteId: event.creditNoteId || null,
      action: event.action,
      status: eventStatus,
      amount: Number(event.amount),
      walletDelta: Number(event.walletDelta),
      appliedDelta: Number(event.appliedDelta),
      balanceBefore: event.balanceBefore ?? null,
      balanceAfter: event.balanceAfter ?? null,
      reason: String(event.reason || "").slice(0, 160),
      actor: event.actor || null,
      compensatesOperationId: String(event.compensatesOperationId || "").slice(0, 64),
      effectiveAt: event.effectiveAt || client.updatedAt || client.createdAt || new Date()
    };
    if (
      !["apply", "reverse", "compensate"].includes(record.action)
      || !Number.isFinite(record.amount)
      || record.amount <= 0
      || !Number.isFinite(record.walletDelta)
      || !Number.isFinite(record.appliedDelta)
      || Number.isNaN(new Date(record.effectiveAt).getTime())
    ) return [];

    const insertRecord = { ...record };
    const update = { $setOnInsert: insertRecord };
    if (eventStatus === "compensated") {
      // MongoDB rejects the same path in $set and $setOnInsert.
      delete update.$setOnInsert.status;
      update.$set = { status: "compensated" };
    }
    return [{
      updateOne: {
        filter: { createdBy, operationId },
        update,
        upsert: true
      }
    }];
  });

  // A compensation event remains linked to its original even after that original
  // has aged out of the customer's 100-event cache.
  for (const event of events) {
    const originalOperationId = String(event?.compensatesOperationId || "").trim();
    if (event?.action !== "compensate" || !originalOperationId) continue;
    operations.push({
      updateOne: {
        filter: { createdBy, operationId: originalOperationId },
        update: { $set: { status: "compensated" } },
        upsert: false
      }
    });
  }
  return operations;
}

async function archiveClientWalletMutationHistory(client, { session = null } = {}) {
  const operations = buildArchiveOperations(client);
  if (!operations.length) return { archived: 0, inserted: 0, updated: 0 };

  const operationIds = [...new Set(operations.map(operation =>
    String(operation.updateOne?.filter?.operationId || "")
  ).filter(Boolean))];
  const existingQuery = CustomerWalletMutation.find({
    createdBy: client.createdBy,
    operationId: { $in: operationIds }
  }).select("operationId status");
  if (session) existingQuery.session(session);
  const existingRows = await existingQuery.lean();
  const existingById = new Map(existingRows.map(row => [String(row.operationId), row]));

  const writes = [];
  let inserted = 0;
  let updated = 0;
  for (const operation of operations) {
    const filter = operation.updateOne.filter;
    const operationId = String(filter.operationId || "");
    const existing = existingById.get(operationId);
    const desiredStatus = operation.updateOne.update?.$set?.status;

    if (!existing) {
      if (operation.updateOne.update?.$setOnInsert) {
        writes.push(operation);
        inserted += 1;
      }
      continue;
    }

    if (desiredStatus === "compensated" && existing.status !== "compensated") {
      writes.push({
        updateOne: {
          filter: { createdBy: client.createdBy, operationId },
          update: { $set: { status: "compensated" } },
          upsert: false
        }
      });
      updated += 1;
    }
  }

  if (writes.length) {
    const options = { ordered: false };
    if (session) options.session = session;
    await CustomerWalletMutation.bulkWrite(writes, options);
  }
  return { archived: operations.length, inserted, updated };
}

/**
 * Copies the surviving embedded customer-wallet cache into its permanent,
 * tenant-scoped ledger. The upsert key makes repeated startup runs safe.
 */
async function backfillLegacyCustomerWalletMutations({ batchSize = 100, writeBatchSize = 500 } = {}) {
  const cursor = Client.find({
    creditBalanceMutationHistory: { $exists: true, $ne: [] }
  })
    .select("_id createdBy createdAt updatedAt creditBalanceMutationHistory creditBalanceCompensatedOperationIds")
    .lean()
    .cursor({ batchSize });

  let clientsScanned = 0;
  let eventsArchived = 0;
  let pending = [];

  const flush = async () => {
    if (!pending.length) return;
    const operations = pending;
    pending = [];
    const result = await CustomerWalletMutation.bulkWrite(operations, { ordered: false });
    eventsArchived += operations.length;
    return result;
  };

  for await (const client of cursor) {
    clientsScanned += 1;
    pending.push(...buildArchiveOperations(client));
    if (pending.length >= writeBatchSize) await flush();
  }
  await flush();
  return { clientsScanned, eventsArchived };
}

module.exports = {
  archiveClientWalletMutationHistory,
  backfillLegacyCustomerWalletMutations
};
