/**
 * Starting points for diagrams written as code (Mermaid, PlantUML, C4),
 * inserted as code blocks that Noter draws. Each one is small, valid,
 * and shows the syntax worth knowing. DOM-free, tested in
 * snippets.test.ts.
 */

export interface Snippet {
  id: string;
  title: string;
  /** The code block language: "mermaid", "plantuml" or "structurizr". */
  language: string;
  keywords: string;
  text: string;
}

export const SNIPPETS: Snippet[] = [
  {
    id: "flowchart",
    title: "Mermaid flowchart",
    language: "mermaid",
    keywords: "flow chart graph process decision",
    text: `flowchart TD
  start([Start]) --> check{Is it working?}
  check -- Yes --> ship[Ship it]
  check -- No --> fix[Fix it]
  fix --> check
  ship --> done([Done])`,
  },
  {
    id: "sequence",
    title: "Mermaid sequence diagram",
    language: "mermaid",
    keywords: "sequence messages actors calls interaction",
    text: `sequenceDiagram
  autonumber
  actor User
  participant App
  participant API
  User->>App: Click "Save"
  App->>+API: PUT /notes/42
  API-->>-App: 200 OK
  App-->>User: Saved`,
  },
  {
    id: "class",
    title: "Mermaid class diagram",
    language: "mermaid",
    keywords: "class uml types inheritance",
    text: `classDiagram
  class Note {
    +String title
    +Page[] pages
    +save()
  }
  class Page {
    +String title
    +Block[] blocks
  }
  Note "1" *-- "many" Page`,
  },
  {
    id: "state",
    title: "Mermaid state diagram",
    language: "mermaid",
    keywords: "state machine transitions lifecycle",
    text: `stateDiagram-v2
  [*] --> Draft
  Draft --> Review: submit
  Review --> Draft: changes requested
  Review --> Published: approve
  Published --> [*]`,
  },
  {
    id: "er",
    title: "Mermaid entity relationship",
    language: "mermaid",
    keywords: "er erd database schema tables relations",
    text: `erDiagram
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--|{ LINE_ITEM : contains
  PRODUCT ||--o{ LINE_ITEM : "ordered in"
  CUSTOMER {
    string name
    string email
  }`,
  },
  {
    id: "gantt",
    title: "Mermaid Gantt chart",
    language: "mermaid",
    keywords: "gantt schedule plan timeline project",
    text: `gantt
  title Release plan
  dateFormat YYYY-MM-DD
  section Build
    Design      :done, d1, 2026-01-05, 5d
    Implement   :active, d2, after d1, 10d
  section Ship
    Test        :d3, after d2, 4d
    Release     :milestone, after d3, 0d`,
  },
  {
    id: "pie",
    title: "Mermaid pie chart",
    language: "mermaid",
    keywords: "pie chart share proportion",
    text: `pie title Where the time goes
  "Meetings" : 30
  "Focus work" : 50
  "Email" : 20`,
  },
  {
    id: "mindmap",
    title: "Mermaid mind map",
    language: "mermaid",
    keywords: "mind map brainstorm ideas tree",
    text: `mindmap
  root((Project))
    Goals
      Faster saves
      Fewer clicks
    Risks
      Scope
    People
      Design
      Engineering`,
  },
  {
    id: "timeline",
    title: "Mermaid timeline",
    language: "mermaid",
    keywords: "timeline history milestones events",
    text: `timeline
  title Product history
  2024 : Idea : Prototype
  2025 : First release
  2026 : Plugins : Vault`,
  },
  {
    id: "git",
    title: "Mermaid git graph",
    language: "mermaid",
    keywords: "git branch merge commits",
    text: `gitGraph
  commit
  branch feature
  checkout feature
  commit
  commit
  checkout main
  merge feature
  commit`,
  },
  {
    id: "journey",
    title: "Mermaid user journey",
    language: "mermaid",
    keywords: "journey ux experience steps satisfaction",
    text: `journey
  title Writing a note
  section Start
    Open Noter: 5: Me
    Find the note: 3: Me
  section Write
    Type: 5: Me
    Add a diagram: 4: Me`,
  },
  {
    id: "plantuml-sequence",
    title: "PlantUML sequence diagram",
    language: "plantuml",
    keywords: "plantuml uml sequence messages",
    text: `@startuml
actor User
participant App
database Store
User -> App: Save
App -> Store: write
Store --> App: ok
App --> User: Saved
@enduml`,
  },
  {
    id: "plantuml-class",
    title: "PlantUML class diagram",
    language: "plantuml",
    keywords: "plantuml uml class types",
    text: `@startuml
class Note {
  +title: String
  +save()
}
class Page {
  +title: String
}
Note "1" *-- "many" Page
@enduml`,
  },
  {
    id: "plantuml-usecase",
    title: "PlantUML use case diagram",
    language: "plantuml",
    keywords: "plantuml uml use case actors",
    text: `@startuml
left to right direction
actor Writer
rectangle Noter {
  Writer -- (Write a note)
  Writer -- (Draw a diagram)
  (Draw a diagram) .> (Write a note) : extends
}
@enduml`,
  },
  {
    id: "c4",
    title: "C4 system context (Structurizr)",
    language: "structurizr",
    keywords: "c4 architecture system context containers structurizr",
    text: `workspace {
  model {
    user = person "User"
    app = softwareSystem "Noter" {
      ui = container "Webview" "TypeScript"
      core = container "Bun process" "TypeScript"
    }
    user -> ui "Writes notes in"
    ui -> core "Saves through"
  }
  views {
    container app {
      include *
      autolayout lr
    }
  }
}`,
  },
];

export function snippetById(id: string): Snippet | undefined {
  return SNIPPETS.find((snippet) => snippet.id === id);
}
