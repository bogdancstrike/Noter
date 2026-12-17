import type { DocChapter } from "../types";

export const tutorials: DocChapter = {
  id: "tutorials",
  title: "Hands-on tutorials",
  icon: "lucide:book-open",
  summary: "Try a checkout launch in a fresh copy of Harbor checkout. Open the practice note once, then use Shift F1 to return to these steps.",
  sections: [
    {
      id: "brief",
      title: "Edit the launch brief",
      body: `The practice note has ten pages. You can try the exercises in any order. Press **Esc** to return to your note. Select a screenshot to enlarge it.

1. In **Launch brief**, tick *Retry a payment on a slow connection*. The task is crossed out.
2. Choose **Heading** at the bottom of the page. Type **Pilot results** and press **Enter** to start a paragraph.
3. Write what happened. Type \`[[Order API\` and choose **Order API** to link to the test cases.
4. Hold **Ctrl** over the link to preview the page. Look for the new heading under **Launch brief** in the explorer.

**Keep your work.** Press **Ctrl S** and pick a name for your copy. Opening the practice note again starts a separate exercise. See [Saving and drafts](doc:getting-started/saving).`,
      screenshot: { name: "editor", caption: "Launch brief combines page links, a milestone table, tasks and a quote. The buttons along the bottom add blocks." },
    },
    {
      id: "table",
      title: "Add a milestone and move a block",
      body: `1. In **Launch brief**, click the *Pilot* cell under *Workstream*. Press **Ctrl Enter** to insert a row below it.
2. Type **Follow-up**, press **Tab**, type **Dan**, press **Tab** again and enter **Planned**. Use **Shift Tab** to move back.
3. Hover over the quote. Drag its six-dot handle up to the line just above *Before the pilot*. Release to move the quote and its attribution together.
4. Press **Ctrl Z** to undo the move. For a keyboard alternative, open the handle menu and choose **Move up**.

The small grips along the table edges move individual rows and columns. The six-dot handle moves the entire block. See [Editing tables](doc:writing/tables).`,
      screenshot: { name: "table", caption: "The table has column grips above it, row grips on the left and a toolbar underneath. The + beside the six dots inserts a separate block." },
    },
    {
      id: "split",
      title: "Compare two pages side by side",
      body: `1. Open **Launch brief**. Press **Ctrl Alt Backslash** to split the page to the right.
2. Click the right pane, then choose **Order API** in the explorer. The brief stays on the left.
3. Drag the divider to give the code more room. Double-click the divider to return to equal widths.
4. Click the right pane and press **Ctrl Alt W** to close that pane. **Ctrl W** closes the note.

For three or four pages, see [Tiling layouts](doc:split-view/layouts). To tile the entire window on your desktop, see [Window size and zoom](doc:window/responsive).`,
      screenshot: { name: "split", caption: "The blue line above Order API marks the active pane. Launch brief stays visible for reference." },
    },
    {
      id: "code",
      title: "Try a code change",
      body: `1. Open **Order API**. Read the two test cases underneath the Python example.
2. Click in the code and select \`basket\`. Press **Ctrl D** to select the next occurrence. Type \`cart\` to change both at once.
3. Press **Esc** to return to one cursor. Press **Ctrl Z** in the block to undo the edit.

The example illustrates retry behaviour. The [code editor](doc:writing/code) highlights the text and keeps indentation as you type. It does not execute the sample.`,
      screenshot: { name: "code", caption: "The language field at the top right of the code block controls syntax highlighting." },
    },
    {
      id: "palette",
      title: "Find a command by language",
      body: `1. On **Order API**, click inside the code without selecting text.
2. Press **Ctrl Shift P** and type \`highlight\`. Each language has its own command. File extensions appear to the right when space permits.
3. Narrow the search to \`highlight python\`, select **Highlight as Python** and press **Enter**. Check the language field in the block.
4. To explore commands without making changes, open the palette again and press **Esc**.

With text selected, the command can make a new code block. Outside a code block it can affect all code on the page. See [The command palette](doc:search/palette).`,
      screenshot: { name: "palette", caption: "Search results for highlight show the command names first. The arrow keys move the selection." },
    },
    {
      id: "diagram",
      title: "Trace a request in the diagram",
      body: `1. Open **Order flow**. Double-click the drawing or choose **Edit diagram**.
2. Choose **Fit view** to see the whole cloud region. Follow the line from *API gateway* to *Order service*.
3. With **Select** active, drag *Order service* a little. Watch its connectors follow. **Ctrl Z** restores the previous position.
4. Double-click the node to edit its label. Close the studio with **×** (or \`Esc\`) to return to the page and check the updated drawing.

To add a connection, drag a dot on one node to another node. See [The diagram studio](doc:writing/diagrams).`,
      screenshot: { name: "studio", caption: "The studio places tools on the left and the inspector on the right. Fit view frames the entire order flow." },
    },
    {
      id: "board",
      title: "Finish a card on the release board",
      body: `1. Open **Release board** and click **Test duplicate orders** in *In progress*. One of its three subtasks is complete.
2. Tick the two remaining subtasks and return to the board. Check that the progress count has changed.
3. Drag the card to **Done**. You can also focus the card and press **Ctrl →** to move it one column to the right.
4. Click the card again to review its checklist. Moving the card keeps its details.

These cards belong to this [Kanban board](doc:page-types/kanban). The next exercise uses a board whose cards each open a page.`,
      screenshot: { name: "board", caption: "Test duplicate orders starts in the middle column with a QA label and one completed subtask." },
    },
    {
      id: "base",
      title: "Update a decision through a base",
      body: `1. Open **Decision log**. Four child pages appear in a table grouped by the **status** property.
2. Choose **Board** above the table. Drag *Confirmation email* from **Proposed** to **Accepted**.
3. Open **Confirmation email** in the explorer. Its status now reads *Accepted*.
4. Return to **Decision log** and choose **Table**. The *Accepted* group now contains three pages.

If a new decision is missing, check **Under this page** and the active filters. The decision must be a child of the log to appear in this view. See [Bases](doc:writing/bases).`,
      screenshot: { name: "base", caption: "Decision log starts with two accepted and two proposed pages. Each row reads its owner and status from the linked page." },
    },
    {
      id: "graph",
      title: "Find pages that refer to the API",
      body: `1. Close the studio or planner and press **Ctrl G**. Choose **Links** and **Whole note**.
2. Type \`Order API\` in **Find**. Hover over its dot to follow the connections to the decision pages.
3. Switch to **List** for named links in both directions. Open **Order API** and scroll down to its backlinks.
4. Press **Ctrl Shift G** there to explore the local graph. Start with depth 1 to see immediate neighbours.

Use **Fit** if the map drifts out of view. See [Graph display options](doc:graph/display).`,
      screenshot: { name: "graph", caption: "In the whole-note graph, Order API and Release board connect several decisions. Dot positions can vary." },
    },
    {
      id: "planner",
      title: "Test a schedule change",
      body: `1. Open **Launch schedule**, then **Open planner**. Select **Week**. Drag the vertical divider left if the chart is cut off.
2. Select **Build checkout** and open **Details**. Its duration is ten working days. Note the date of the *Launch* milestone.
3. In **Duration**, enter \`12d\` and press **Enter**. Follow the dependency lines and check the new finish date. The calendar skips non-working days.
4. Use **Undo** to restore the ten-day task. Close the planner with **×** (or \`Esc\`) to return to the note.

**F1** shows planner shortcuts while the planner is open. Close it before returning to the manual. See [Editing a plan](doc:projects/editing) and [Exporting plans](doc:projects/saving).`,
      screenshot: { name: "planner", caption: "Build checkout is selected. Its schedule, predecessor and assigned resource appear below the Gantt chart." },
    },
    {
      id: "share",
      title: "Share a copy and check it",
      body: `1. Press **Ctrl Shift S** and save a copy as \`Harbor review.noter.html\`.
2. Choose **File › Reveal in file manager**. Open the copy in a browser using the file manager’s **Open With** action.
3. Follow the link from **Launch brief** to **Order flow**. Check that the diagram and the schedule are visible.
4. Open the same file in Noter to continue editing. If you only want to share one part, [export a branch](doc:import-export/branch).

The HTML contains the editable data for the whole note. Check every page before sending a copy. For a fixed print layout, see [PDF export](doc:import-export/pdf).`,
    },
  ],
};
