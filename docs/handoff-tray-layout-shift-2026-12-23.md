# Handoff: stop the fly-in's Screen tab from shifting

**Goal:** Clicking a screen shortcut in the taskbar fly-in must not move
anything. Today the "Back to schedule" row appears at the bottom of the Screen
comfort card, so the card grows and everything around it jumps. Anton asked for
the same fix that Mote Home got.

**State**

- Mote Home: done and checked in a browser with mocked data, commit `e6c1f1d`
  in `D:\Documents\GitHub\mote-home`.
- Mote Desktop: not started. The same code is here, found by reading it, not by
  running it.

**What to change**

1. `src/features/display-comfort/TrayDisplayComfort.tsx`: the
   `{isOverridden && (...)}` row under the sliders causes the jump. Remove it
   and put a round `icon-sm` outline button (`RotateCcw`, tooltip and
   `aria-label` "Back to schedule") in the card's header, just left of
   Pause/Resume. Keep its `clearPending()` and `resume` behaviour.
2. The removed row also held the text "Your schedule is on hold" (manual) and
   "Day and night are both changed" (offset). Show it as the header subtitle in
   place of `controlLabel(status)` while `isOverridden`. Check that it fits next
   to the extra button; it truncates.
3. `src/features/display-comfort/TrayDailyCycle.tsx`: the first row (the large
   "6500 K") gets shorter when paused, because "Your normal screen" is smaller
   text. Give that row `h-5`.

**Differences from Mote Home:** do not copy the files across. This app has the
`status.scheduled` free/Pro split, its own wording, and no pause menu. Mote
Home's `TrayModes.tsx` change does not apply; there are no modes here.

**Decisions:** a header icon button was chosen over always reserving space for
the row, because the panel is already tall. Error messages and the "another
display app is running" notice still add height, on purpose.

**Next step:** make the three edits, then measure the position of the cards
before and after Warmer, Dimmer, dragging a slider, Back to schedule, Pause,
Resume, and Preview. Check the Lights tab too. Nothing should move. Test with
and without Pro.

**Files:** branch `main`, clean when this was written. See the change with
`git -C D:\Documents\GitHub\mote-home show e6c1f1d`. Follow `AGENTS.md` for the
changelog and release notes. Delete this file when done.

**Skills:** `typescript`, `verify`.
