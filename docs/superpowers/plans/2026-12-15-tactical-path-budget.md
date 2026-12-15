# P4b1 — demand-driven tactical routes
Base d28bb379 (#412), refs #399/#119. Diagnostic 49355568513: target A* accounts for 66.8% of fixed-step CPU on the natural WG8 campaign.
- First reproduce actual tactical coordinator queries with instrumented navigation: settled/outside aggro, chase, return, blocked target.
- Keep the existing eager planner and its validation behavior. A typed query entry shares exactly the same decision implementation, deferring target/origin reachability until consumed. Do not change ally, sight, heal, territory or specialist decisions.
- Retain computed route only inside one synchronous updateMonsterTactics call; reuse when exact destination coordinates match. Preserve the authoritative findPath implementation, clearance check, route order, movement, timing, statuses, save and RNG. No cross-step cache or artificial route fallback.
- Verify decision parity across all roles and valid reachability combinations, actual work counts, and pinned paired natural campaign state/event traces and measured step CPU. Full exact-head quality and WG8 gates before merge. Physical FPS remains unmeasured.
- Scope only behaviorPlanner.ts, GameSimulation.ts, EnemyTacticsPathBudget.test.ts, this plan; branch-only diagnostic files stay out of main.
