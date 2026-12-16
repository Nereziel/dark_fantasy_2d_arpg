# P4b2c — demand-driven ally geometry
Refs #399/#119; exact base 847f1fcb (#419). Diagnostic 49773679753 on 2cf96717: 11,730 steps, ally paths rangedAttacker 56,620 / 1,799.41 ms, ambusher 211,136 / 1,349.52 ms, plus list construction and LOS. Neither role uses the planner ally list.
- Construct the same filtered ally list and geometry only for ready healer/support decisions, after existing independent buff/specialist early returns. Preserve cooldown calculation, ally order, group/range filters, tie-breaks, selection, buffs, movement and RNG.
- Scope GameSimulation.ts, EnemyTacticsAllyBudget.test.ts, this plan. No navigation algorithm or public planner API changes; no new dependencies.
- Test-first f5382880, six regression cases; RED not executed independently. Require exact-head quality/WG8/mobile and paired campaign checkpoints, full final hash and measured tactical/ally path work before merge. Physical FPS not claimed.
