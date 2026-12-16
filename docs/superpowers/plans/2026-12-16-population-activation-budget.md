# P4b2b — population activation projections

Refs #399/#119; exact base f56a797fc6a08a85fe083d999f8e8a445ac43201 (#414).
- Reuse the session home identity index for canonical member membership in activeCombatUnits. No repeated allUnits traversal/set construction.
- Own flat roster once and resident projection once per successful refresh; public arrays remain detached, members remain live authoritative references, roster order and extras order preserved.
- Restore invalidates residency, invalid refresh leaves it unchanged. Keep current position, camera union, hysteresis, pins, dead member and windup behavior unchanged.
- Scope: populationLifecycle.ts, GameSimulation.ts, PopulationActivationBudget.test.ts, this plan. No AI, RNG, navigation, world or save changes.
- Test-first eee7c611 (RED not independently run); verify exact-head quality/WG8 and paired natural-campaign hashes and activation/advance time against exact base. Do not equate simulation CPU with FPS.
