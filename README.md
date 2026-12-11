# Canvas Card List

An Obsidian plugin that lists cards from the active Canvas in a right sidebar.

## Usage

Open a Canvas, then run **Canvas Card List: Open Canvas Card List** from the command palette. Use the toggle at the top to switch between **Numbered cards** (the default) and **All cards**. Only the selected list is shown, and the selection is kept while the panel is open, including after saved Canvas changes. The numbered list shows the complete first line of each text card beginning immediately with 0️⃣ through 9️⃣ or 🔟. Cards with no emoji at the start, file cards, links, and groups are excluded from this numbered list.

Items appear as compact, rounded cards without bullet points, sorted by emoji number, then top-to-bottom and left-to-right. Text stays unformatted, wraps to fit the sidebar, and keeps its first-line content. Each box uses the Canvas card's preset or custom color, with a neutral background for uncolored cards; its size fits the text rather than copying the Canvas dimensions. This styling applies to the numbered, all-card, and deleted lists. Deleted cards retain their last observed color; older history without color metadata uses the neutral style. The panel retains the last active Canvas while it has focus, and clears when another non-Canvas view is selected or the Canvas is closed. It updates after changes are saved; unsaved edits may not appear immediately.

The **All cards** option includes every card, sorted bottom-to-top by its top-edge position, then left-to-right for ties. Text cards show their first line, file cards their vault path, links their URL, and groups their label. Empty text cards and unlabeled groups show an untitled label. Numbered cards are also included in this option.

## Card history

Opening a Canvas starts tracking all its cards, including non-numbered text, file, link, and group cards. The plugin creates a companion Markdown note beside it: `Test.canvas` gets `Test.canvas-history.md`. The note contains full card text, node IDs, original and last emoji numbers, first/last observation timestamps, and deletion/restoration events. It is readable and searchable without the plugin. The Canvas JSON is never changed.

A **Deleted cards** subsection appears below the selected list in either mode, grouped by their last number emoji in numeric order. Cards that have never had a numbered text prefix appear in a **Non-numbered** group after the numbered groups. Non-numbered cards deleted before this version first observes them cannot be recovered. Each group shows its card count, for example `4️⃣ (2)`. Use each group's disclosure arrow to show or hide its cards, sorted newest deletion first within the group. Hover over a deleted card to see only its relative deletion detection time, such as `1 day ago`; the card name and full text are omitted from the tooltip but remain in the history note. Individual cards have no expand/collapse arrow. Removing a number prefix does not count as deletion: a previously numbered card stays tracked until its node ID disappears. Undoing deletion restores the card to the present history and retains its deletion/restoration events. Different cards with the same number are tracked separately.

Tracking continues on saved changes after switching away from a Canvas. On startup, existing companion notes resume tracking, including detecting changes made while the plugin was disabled. Renaming or moving a Canvas also moves its history note and updates its link; folder moves are supported. Deleting an entire Canvas keeps its note and archives its tracked cards.

History notes are plugin-managed: do not edit or rename them independently. An existing unrelated note, invalid history metadata, invalid Canvas data, or a rename collision produces an error rather than overwriting history. Keep these notes in vault sync and backups. Only the last observed full text is retained, not every edit; first/last seen and deletion times reflect observations. Cards deleted before tracking began, and changes never observed before deletion, cannot be recovered.

## Build and install

See [build and installation instructions](BUILD.md).
