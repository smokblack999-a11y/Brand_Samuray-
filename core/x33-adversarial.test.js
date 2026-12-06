"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { X33EconomicConsistency, Err, STATUS, MODE } = require("./x33-economic-consistency");

const DATABASE_URL = process.env.DATABASE_URL || "";
const integration = Boolean(DATABASE_URL);

test("X33 adversarial PostgreSQL suite", { skip: !integration }, async () => {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: DATABASE_URL, max: 12 });
  const tenant = "x33_adversarial_" + Date.now() + "_" + Math.random().toString(16).slice(2);
  const schema = fs.readFileSync(path.join(__dirname, "x33-schema.sql"), "utf8");

  await pool.query(schema);
  await pool.query(
    "INSERT INTO tenant_control_state (tenant_id, autonomy_mode) VALUES ($1,'ACTIVE')",
    [tenant]
  );
  await pool.query(
    "INSERT INTO tenant_budgets (tenant_id,budget_limit_micro_kzt,window_reset_at) VALUES ($1,$2,NOW()+3600*INTERVAL '1 second')",
    [tenant, "10000000"]
  );

  const engine = new X33EconomicConsistency(pool, { maxReservationTtlMs: 1000 });

  try {
    const reservations = await Promise.all(
      Array.from({ length: 8 }, () =>
        engine.reserve({}, {
          tenantId: tenant,
          eventId: "same-event",
          estimateMicro: "1000000",
          ttlMs: 500
        })
      )
    );

    assert.equal(reservations.filter(x => !x.idempotentReplay).length, 1);
    assert.equal(reservations.filter(x => x.idempotentReplay).length, 7);

    await assert.rejects(
      () => engine.reserve({}, {
        tenantId: tenant,
        eventId: "same-event",
        estimateMicro: "2000000",
        ttlMs: 500
      }),
      error => error && error.code === Err.IDEMPOTENCY_CONFLICT
    );

    const reservationId = reservations[0].reservationId;
    const settlements = await Promise.all(
      Array.from({ length: 8 }, () => engine.settle({}, reservationId, "700000"))
    );

    assert.equal(settlements.filter(x => !x.idempotentReplay).length, 1);
    assert.equal(settlements.filter(x => x.idempotentReplay).length, 7);

    const budget = await pool.query(
      "SELECT spent_micro_kzt,committed_micro_kzt,unbudgeted_actual_micro_kzt FROM tenant_budgets WHERE tenant_id=$1",
      [tenant]
    );
    assert.deepEqual(budget.rows[0], {
      spent_micro_kzt: "700000",
      committed_micro_kzt: "0",
      unbudgeted_actual_micro_kzt: "0"
    });

    // Ordering A: settlement acquires the reservation after expires_at, before expireSweep.
    const exp = await engine.reserve({}, {
      tenantId: tenant,
      eventId: "expiry-before-sweep",
      estimateMicro: "1000000",
      ttlMs: 100
    });
    await new Promise(resolve => setTimeout(resolve, 140));

    const lateBeforeSweep = await engine.settle({}, exp.reservationId, "900000");
    assert.equal(lateBeforeSweep.status, STATUS.SETTLED_AFTER_EXPIRY);
    assert.equal(lateBeforeSweep.authorizedAmountMicro, "0");
    assert.equal(lateBeforeSweep.unbudgetedMicro, "900000");

    const lateReplay = await engine.settle({}, exp.reservationId, "900000");
    assert.deepEqual({
      status: lateReplay.status,
      actualAmountMicro: lateReplay.actualAmountMicro,
      authorizedAmountMicro: lateReplay.authorizedAmountMicro,
      overageMicro: lateReplay.overageMicro,
      unbudgetedMicro: lateReplay.unbudgetedMicro,
      idempotentReplay: lateReplay.idempotentReplay
    }, {
      status: lateBeforeSweep.status,
      actualAmountMicro: lateBeforeSweep.actualAmountMicro,
      authorizedAmountMicro: lateBeforeSweep.authorizedAmountMicro,
      overageMicro: lateBeforeSweep.overageMicro,
      unbudgetedMicro: lateBeforeSweep.unbudgetedMicro,
      idempotentReplay: true
    });
    await assert.rejects(
      () => engine.settle({}, exp.reservationId, "900001"),
      error => error && error.code === Err.IDEMPOTENCY_CONFLICT
    );
    const lateLedgerCount = await pool.query(
      "SELECT count(*)::int AS count FROM economic_ledger WHERE tenant_id=$1 AND reservation_id=$2 AND operation IN ('SETTLE','SETTLE_OVERAGE','SETTLE_AFTER_EXPIRY')",
      [tenant, exp.reservationId]
    );
    assert.equal(lateLedgerCount.rows[0].count, 1);

    const directBudget = await pool.query(
      "SELECT spent_micro_kzt,committed_micro_kzt,unbudgeted_actual_micro_kzt FROM tenant_budgets WHERE tenant_id=$1",
      [tenant]
    );
    assert.deepEqual(directBudget.rows[0], {
      spent_micro_kzt: "700000",
      committed_micro_kzt: "0",
      unbudgeted_actual_micro_kzt: "900000"
    });
    const directControl = await pool.query(
      "SELECT autonomy_mode::text AS autonomy_mode FROM tenant_control_state WHERE tenant_id=$1",
      [tenant]
    );
    assert.equal(directControl.rows[0].autonomy_mode, MODE.TRIPPED);
    const directLedger = await pool.query(
      "SELECT operation::text AS operation,delta_spent_micro,delta_committed_micro,delta_unbudgeted_micro FROM economic_ledger WHERE tenant_id=$1 AND reservation_id=$2 AND operation='SETTLE_AFTER_EXPIRY'",
      [tenant, exp.reservationId]
    );
    assert.deepEqual(directLedger.rows[0], {
      operation: "SETTLE_AFTER_EXPIRY",
      delta_spent_micro: "0",
      delta_committed_micro: "-1000000",
      delta_unbudgeted_micro: "900000"
    });
    assert.equal((await engine.auditTenantIntegrity({}, tenant)).ok, true);

    // Ordering B: expireSweep releases the reservation first; a later settlement
    // must still record the actual provider cost and trip autonomy.
    const sweepTenant = tenant + "_sweep_first";
    await pool.query(
      "INSERT INTO tenant_control_state (tenant_id, autonomy_mode) VALUES ($1,'ACTIVE')",
      [sweepTenant]
    );
    await pool.query(
      "INSERT INTO tenant_budgets (tenant_id,budget_limit_micro_kzt,window_reset_at) VALUES ($1,$2,NOW()+3600*INTERVAL '1 second')",
      [sweepTenant, "10000000"]
    );
    const sweepEngine = new X33EconomicConsistency(pool, { maxReservationTtlMs: 1000 });
    const expAfterSweep = await sweepEngine.reserve({}, {
      tenantId: sweepTenant,
      eventId: "expiry-after-sweep",
      estimateMicro: "1000000",
      ttlMs: 100
    });
    await new Promise(resolve => setTimeout(resolve, 140));
    const sweepResult = await sweepEngine.expireSweep({}, { limit: 100 });
    assert.ok(sweepResult.expired >= 1);
    const expiredRow = await pool.query(
      "SELECT status::text AS status FROM tenant_reservations WHERE reservation_id=$1",
      [expAfterSweep.reservationId]
    );
    assert.equal(expiredRow.rows[0].status, STATUS.EXPIRED);

    const lateAfterSweep = await sweepEngine.settle({}, expAfterSweep.reservationId, "900000");
    assert.equal(lateAfterSweep.status, STATUS.SETTLED_AFTER_EXPIRY);
    assert.equal(lateAfterSweep.authorizedAmountMicro, "0");
    assert.equal(lateAfterSweep.unbudgetedMicro, "900000");
    const sweepBudget = await pool.query(
      "SELECT spent_micro_kzt,committed_micro_kzt,unbudgeted_actual_micro_kzt FROM tenant_budgets WHERE tenant_id=$1",
      [sweepTenant]
    );
    assert.deepEqual(sweepBudget.rows[0], {
      spent_micro_kzt: "0",
      committed_micro_kzt: "0",
      unbudgeted_actual_micro_kzt: "900000"
    });
    const sweepControl = await pool.query(
      "SELECT autonomy_mode::text AS autonomy_mode FROM tenant_control_state WHERE tenant_id=$1",
      [sweepTenant]
    );
    assert.equal(sweepControl.rows[0].autonomy_mode, MODE.TRIPPED);
    const sweepLedger = await pool.query(
      "SELECT operation::text AS operation,delta_spent_micro,delta_committed_micro,delta_unbudgeted_micro FROM economic_ledger WHERE tenant_id=$1 AND reservation_id=$2 AND operation='SETTLE_AFTER_EXPIRY'",
      [sweepTenant, expAfterSweep.reservationId]
    );
    assert.deepEqual(sweepLedger.rows[0], {
      operation: "SETTLE_AFTER_EXPIRY",
      delta_spent_micro: "0",
      delta_committed_micro: "0",
      delta_unbudgeted_micro: "900000"
    });
    assert.equal((await sweepEngine.auditTenantIntegrity({}, sweepTenant)).ok, true);

    // Ordering C: settlement starts before expiry but waits on the tenant budget
    // lock until after expiry. PostgreSQL NOW() is fixed at transaction start;
    // clock_timestamp() is required to observe expiry after the lock wait.
    const waitTenant = tenant + "_lock_wait";
    await pool.query(
      "INSERT INTO tenant_control_state (tenant_id, autonomy_mode) VALUES ($1,'ACTIVE')",
      [waitTenant]
    );
    await pool.query(
      "INSERT INTO tenant_budgets (tenant_id,budget_limit_micro_kzt,window_reset_at) VALUES ($1,$2,NOW()+3600*INTERVAL '1 second')",
      [waitTenant, "10000000"]
    );
    const waitEngine = new X33EconomicConsistency(pool, { maxReservationTtlMs: 1000 });
    const expWhileWaiting = await waitEngine.reserve({}, {
      tenantId: waitTenant,
      eventId: "expiry-during-budget-lock-wait",
      estimateMicro: "1000000",
      ttlMs: 300
    });
    const blocker = await pool.connect();
    let blockerOpen = true;
    let pendingSettlement;
    try {
      await blocker.query("BEGIN");
      await blocker.query(
        "SELECT tenant_id FROM tenant_budgets WHERE tenant_id=$1 FOR UPDATE",
        [waitTenant]
      );
      pendingSettlement = waitEngine.settle({}, expWhileWaiting.reservationId, "900000");

      let observedLockWait = false;
      const lockDeadline = Date.now() + 2000;
      while (Date.now() < lockDeadline) {
        const activity = await pool.query(
          "SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%tenant_budgets%'"
        );
        if (activity.rows[0].count > 0) {
          observedLockWait = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(observedLockWait, true, "settlement must be observed waiting on the held budget lock");

      let expiryObserved = false;
      const expiryDeadline = Date.now() + 2000;
      while (Date.now() < expiryDeadline) {
        const expiry = await pool.query(
          "SELECT expires_at<=clock_timestamp() AS expired FROM tenant_reservations WHERE reservation_id=$1",
          [expWhileWaiting.reservationId]
        );
        if (expiry.rows[0].expired) {
          expiryObserved = true;
          break;
        }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      assert.equal(expiryObserved, true, "reservation must expire while settlement is blocked");

      await blocker.query("COMMIT");
      blockerOpen = false;
      blocker.release();

      const lateAfterLockWait = await pendingSettlement;
      assert.equal(lateAfterLockWait.status, STATUS.SETTLED_AFTER_EXPIRY);
      assert.equal(lateAfterLockWait.authorizedAmountMicro, "0");
      assert.equal(lateAfterLockWait.unbudgetedMicro, "900000");
      const waitBudget = await pool.query(
        "SELECT spent_micro_kzt,committed_micro_kzt,unbudgeted_actual_micro_kzt FROM tenant_budgets WHERE tenant_id=$1",
        [waitTenant]
      );
      assert.deepEqual(waitBudget.rows[0], {
        spent_micro_kzt: "0",
        committed_micro_kzt: "0",
        unbudgeted_actual_micro_kzt: "900000"
      });
      const waitControl = await pool.query(
        "SELECT autonomy_mode::text AS autonomy_mode FROM tenant_control_state WHERE tenant_id=$1",
        [waitTenant]
      );
      assert.equal(waitControl.rows[0].autonomy_mode, MODE.TRIPPED);
      assert.equal((await waitEngine.auditTenantIntegrity({}, waitTenant)).ok, true);
    } finally {
      if (blockerOpen) {
        await blocker.query("ROLLBACK").catch(() => {});
        blocker.release();
      }
      if (pendingSettlement) await pendingSettlement.catch(() => {});
    }

    // Fault injection: fail RESERVE ledger append after reservation and budget writes.
    // The transaction must leave no reservation, budget commitment, or ledger row.
    const reserveFaultTenant = "x33_fault_reserve_" + Date.now() + "_" + Math.random().toString(16).slice(2);
    await pool.query(
      "INSERT INTO tenant_control_state (tenant_id, autonomy_mode) VALUES ($1,'ACTIVE')",
      [reserveFaultTenant]
    );
    await pool.query(
      "INSERT INTO tenant_budgets (tenant_id,budget_limit_micro_kzt,window_reset_at) VALUES ($1,$2,NOW()+3600*INTERVAL '1 second')",
      [reserveFaultTenant, "10000000"]
    );
    const reserveFaultEngine = new X33EconomicConsistency(pool, { maxReservationTtlMs: 1000 });
    await pool.query(`
      CREATE OR REPLACE FUNCTION x33_test_fail_reserve_ledger() RETURNS trigger
      LANGUAGE plpgsql AS $x33reserve$
      BEGIN
        IF NEW.tenant_id = '${reserveFaultTenant}' AND NEW.operation::text = 'RESERVE' THEN
          RAISE EXCEPTION 'injected X33 reserve ledger failure';
        END IF;
        RETURN NEW;
      END;
      $x33reserve$;
      DROP TRIGGER IF EXISTS x33_test_fail_reserve_ledger_trigger ON economic_ledger;
      CREATE TRIGGER x33_test_fail_reserve_ledger_trigger
      BEFORE INSERT ON economic_ledger
      FOR EACH ROW EXECUTE FUNCTION x33_test_fail_reserve_ledger();
    `);
    try {
      await assert.rejects(
        () => reserveFaultEngine.reserve({}, {
          tenantId: reserveFaultTenant,
          eventId: "reserve-ledger-insert-failure",
          estimateMicro: "1000000",
          ttlMs: 900
        }),
        /injected X33 reserve ledger failure/
      );
    } finally {
      await pool.query("DROP TRIGGER IF EXISTS x33_test_fail_reserve_ledger_trigger ON economic_ledger");
      await pool.query("DROP FUNCTION IF EXISTS x33_test_fail_reserve_ledger()");
    }
    const reserveFaultState = await pool.query(
      "SELECT b.spent_micro_kzt,b.committed_micro_kzt,b.unbudgeted_actual_micro_kzt,c.autonomy_mode::text AS autonomy_mode,(SELECT count(*)::int FROM tenant_reservations r WHERE r.tenant_id=b.tenant_id) AS reservation_count,(SELECT count(*)::int FROM economic_ledger l WHERE l.tenant_id=b.tenant_id) AS ledger_count FROM tenant_budgets b JOIN tenant_control_state c ON c.tenant_id=b.tenant_id WHERE b.tenant_id=$1",
      [reserveFaultTenant]
    );
    assert.deepEqual(reserveFaultState.rows[0], {
      spent_micro_kzt: "0",
      committed_micro_kzt: "0",
      unbudgeted_actual_micro_kzt: "0",
      autonomy_mode: "ACTIVE",
      reservation_count: 0,
      ledger_count: 0
    });
    assert.equal((await reserveFaultEngine.auditTenantIntegrity({}, reserveFaultTenant)).ok, true);

    // Fault injection: fail ledger append after settlement has updated reservation
    // and budget rows. PostgreSQL must roll the entire transaction back.
    const faultTenant = "x33_fault_injection_" + Date.now() + "_" + Math.random().toString(16).slice(2);
    await pool.query(
      "INSERT INTO tenant_control_state (tenant_id, autonomy_mode) VALUES ($1,'ACTIVE')",
      [faultTenant]
    );
    await pool.query(
      "INSERT INTO tenant_budgets (tenant_id,budget_limit_micro_kzt,window_reset_at) VALUES ($1,$2,NOW()+3600*INTERVAL '1 second')",
      [faultTenant, "10000000"]
    );
    const faultEngine = new X33EconomicConsistency(pool, { maxReservationTtlMs: 1000 });
    const faultReservation = await faultEngine.reserve({}, {
      tenantId: faultTenant,
      eventId: "ledger-insert-failure",
      estimateMicro: "1000000",
      ttlMs: 900
    });
    await pool.query(`
      CREATE OR REPLACE FUNCTION x33_test_fail_settlement_ledger() RETURNS trigger
      LANGUAGE plpgsql AS $x33$
      BEGIN
        IF NEW.tenant_id LIKE 'x33_fault_injection_%' AND NEW.operation::text = 'SETTLE' THEN
          RAISE EXCEPTION 'injected X33 settlement ledger failure';
        END IF;
        RETURN NEW;
      END;
      $x33$;
      DROP TRIGGER IF EXISTS x33_test_fail_settlement_ledger_trigger ON economic_ledger;
      CREATE TRIGGER x33_test_fail_settlement_ledger_trigger
      BEFORE INSERT ON economic_ledger
      FOR EACH ROW EXECUTE FUNCTION x33_test_fail_settlement_ledger();
    `);
    try {
      await assert.rejects(
        () => faultEngine.settle({}, faultReservation.reservationId, "700000"),
        /injected X33 settlement ledger failure/
      );
    } finally {
      await pool.query("DROP TRIGGER IF EXISTS x33_test_fail_settlement_ledger_trigger ON economic_ledger");
      await pool.query("DROP FUNCTION IF EXISTS x33_test_fail_settlement_ledger()");
    }
    const faultState = await pool.query(
      "SELECT r.status::text AS status,r.actual_amount_micro,b.spent_micro_kzt,b.committed_micro_kzt,b.unbudgeted_actual_micro_kzt,c.autonomy_mode::text AS autonomy_mode,(SELECT count(*)::int FROM economic_ledger l WHERE l.tenant_id=r.tenant_id AND l.reservation_id=r.reservation_id AND l.operation='SETTLE') AS settlement_ledger_count FROM tenant_reservations r JOIN tenant_budgets b ON b.tenant_id=r.tenant_id JOIN tenant_control_state c ON c.tenant_id=r.tenant_id WHERE r.reservation_id=$1",
      [faultReservation.reservationId]
    );
    assert.deepEqual(faultState.rows[0], {
      status: "ACTIVE",
      actual_amount_micro: null,
      spent_micro_kzt: "0",
      committed_micro_kzt: "1000000",
      unbudgeted_actual_micro_kzt: "0",
      autonomy_mode: "ACTIVE",
      settlement_ledger_count: 0
    });
    assert.equal((await faultEngine.auditTenantIntegrity({}, faultTenant)).ok, true);

    const before = await pool.query(
      "SELECT spent_micro_kzt,committed_micro_kzt,unbudgeted_actual_micro_kzt,version FROM tenant_budgets WHERE tenant_id=$1",
      [tenant]
    );

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE tenant_budgets SET spent_micro_kzt=spent_micro_kzt+999999 WHERE tenant_id=$1",
        [tenant]
      );
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }

    const after = await pool.query(
      "SELECT spent_micro_kzt,committed_micro_kzt,unbudgeted_actual_micro_kzt,version FROM tenant_budgets WHERE tenant_id=$1",
      [tenant]
    );
    assert.deepEqual(after.rows[0], before.rows[0]);
  } finally {
    // The economic ledger is intentionally append-only and references tenant state.
    // This test uses a unique tenant ID in an ephemeral CI database; retain its rows
    // rather than bypassing the production immutability trigger during cleanup.
    await pool.end();
  }
});
