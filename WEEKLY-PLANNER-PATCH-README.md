# Weekly planner consolidated patch

Copy the included folders into the app root, replacing matching files. Deploy as usual. No database migration, dependency update or environment changes. This includes the pending advisory and reconciliation changes and can be applied directly over the recovery check-in baseline or the earlier dose-review fix on main. No intermediate planner patch is needed.

- When training-day count is unchanged, carry each previous session forward once in training order onto the selected dates. The coach can rearrange session contents among those dates; continuity now follows the template and no longer forces the old template back onto a date. If the number of sessions differs, plan the remaining days from scratch using the mesocycle, completed dose and prior week as context.
- The coach can add sets or use an eligible active-library exercise for a new weekly slot, including outside the template movements, when warranted by priorities, pain, recovery or time. Completed workouts are fixed. New or moved slots are proposed weekly changes; approval does not rewrite mesocycle templates.
- A local pass can close small gaps by adding regular work to existing suitable slots when estimated time and other checks allow. It does not undo explained dose choices or increase pain-flagged work. Free-text restrictions or active local symptoms leave allocation decisions to the coach.
- Unexplained dose gaps and concentrated maintenance work are review notes. Invalid dates, slot references, unavailable exercise approval and structural limits retain their existing checks. No additional AI calls or retries.

Offline regressions cover calendar shifts, session swaps, extra exercise slots, dose reconciliation and prior weekly validation.
