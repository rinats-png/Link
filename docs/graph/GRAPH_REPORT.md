# Graph Report - graph  (2026-11-30)

## Corpus Check
- 197 files · ~164,728 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 2339 nodes · 6763 edges · 91 communities (82 shown, 9 thin omitted)
- Extraction: 97% EXTRACTED · 3% INFERRED · 0% AMBIGUOUS · INFERRED: 189 edges (avg confidence: 0.86)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- FlowEngine
- access.ts
- worktree.ts
- DiffPanel.tsx
- ChatRuntime
- SidebarTree.tsx
- project/index.ts
- SchedulesPanel.tsx
- shared/types.ts
- server/index.ts
- changes/index.ts
- Palette.tsx
- engine.ts
- NodeView.tsx
- ref_shared_types
- displayName
- useChats
- CanvasView.tsx
- server/context.ts
- canvas/store.ts
- Board
- sessions.ts
- toast
- HttpError
- writeJson
- tabs.ts
- Composer.tsx
- overlays.tsx
- Thread.tsx
- livePreview.ts
- permissions.ts
- TurnSink
- schedules/index.ts
- canvas/api.ts
- FlowBar.tsx
- claude.ts
- menus.tsx
- registry.ts
- ref_react
- flow/state.ts
- markdown.tsx
- geometry.ts
- SettingsDialog.tsx
- CanvasStore
- NoteView.tsx
- ws.ts
- VaultState
- Pending.tsx
- tessera-ctl.mjs
- api
- store/vault.ts
- DockState
- skills/index.ts
- canvas/context.ts
- FilesPanel.tsx
- ChatsState
- chats.ts
- TabsState
- CardView.tsx
- util.ts
- test-entry.tsx
- store/settings.ts
- CodeEditor.tsx
- scope.ts
- ViewerPanel.tsx
- Tiles
- codeTheme.ts
- TerminalPanel.tsx
- lib/api.ts
- Provider
- demo.ts
- usage/index.ts
- RowHandlers
- urls.ts
- attachments.ts
- ProjectStore
- files-store.ts
- ErrorBoundary
- note/commands.ts
- Dock.tsx
- attachCanvasTouch
- MenuList
- ImageView
- ClaudeProvider
- getCanvasStore
- Karten bauen: die Brücke
- canUseTool
- ShellState
- CanvasNodeBase
- EditorHandle
- CheckWidget

## God Nodes (most connected - your core abstractions)
1. `toast()` - 89 edges
2. `HttpError` - 75 edges
3. `displayName()` - 74 edges
4. `FlowEngine` - 58 edges
5. `ChatRuntime` - 55 edges
6. `Board()` - 54 edges
7. `useChats` - 51 edges
8. `useVault` - 50 edges
9. `registerChanges()` - 38 edges
10. `useTabs` - 37 edges

## Surprising Connections (you probably didn't know these)
- `Karten bauen: die Brücke` --references--> `CardRequest`  [INFERRED]
  web/src/views/card/CARD-API.md → shared/types.ts
- `Karten bauen: die Brücke` --references--> `CardResponse`  [INFERRED]
  web/src/views/card/CARD-API.md → shared/types.ts
- `Canvas-Engine` --references--> `CanvasView()`  [INFERRED]
  web/src/canvas/README.md → web/src/canvas/CanvasView.tsx
- `Canvas-Engine` --references--> `readCanvas()`  [INFERRED]
  web/src/canvas/README.md → web/src/canvas/doc.ts
- `Canvas-Engine` --references--> `writeCanvas()`  [INFERRED]
  web/src/canvas/README.md → web/src/canvas/doc.ts

## Import Cycles
- None detected.

## Communities (91 total, 9 thin omitted)

### Community 0 - "FlowEngine"
Cohesion: 0.08
Nodes (31): cut(), FlowEngine, drop(), flowKey(), isOpen(), pad(), stamp(), registerFlows() (+23 more)

### Community 1 - "access.ts"
Cohesion: 0.05
Nodes (48): authorize(), AuthRequest, clientIsLoopback(), CODE_TTL_MS, COOKIE, COOKIE_MAX_AGE_S, cookieHeader(), DEVICE_LOCKED_SETTINGS (+40 more)

### Community 2 - "worktree.ts"
Cohesion: 0.06
Nodes (46): CheckpointMeta, Checkpoints, DEFAULT_EXCLUDES, dirSize(), FileState, isCovered(), isGitlink(), isInside() (+38 more)

### Community 3 - "DiffPanel.tsx"
Cohesion: 0.06
Nodes (54): confirmDialog(), showDialog(), ApplyResult(), DiffHost(), anchorOf(), Code, CommentEditor(), CommentNote() (+46 more)

### Community 4 - "ChatRuntime"
Cohesion: 0.07
Nodes (20): count(), HEAVY, LIGHT, routeModel(), RouteResult, Tier, ChatRuntime, remapKeys() (+12 more)

### Community 5 - "SidebarTree.tsx"
Cohesion: 0.07
Nodes (55): newMenu(), activeFolder(), stripInvalid(), queryWords(), scoreWords(), subsequence(), InlineRename(), KindIcon() (+47 more)

### Community 6 - "project/index.ts"
Cohesion: 0.06
Nodes (55): cache, codeFor(), codeOf(), GitCode, GitInfo, gitInfo(), invalidateGit(), load() (+47 more)

### Community 7 - "SchedulesPanel.tsx"
Cohesion: 0.07
Nodes (52): subscribe(), mountPanelHost(), describeSchedule(), fmtClock(), fmtCost(), fmtCount(), fmtDayLong(), fmtDayShort() (+44 more)

### Community 8 - "shared/types.ts"
Cohesion: 0.03
Nodes (57): ActivityItem, AgentAnswer, AgentQuestion, AgentRequest, Attachment, CanvasEdge, CanvasFile, CanvasNode (+49 more)

### Community 9 - "server/index.ts"
Cohesion: 0.08
Nodes (31): APP_DIR_NAME, APP_ROOT, ConfigOverrides, loadConfig(), prepareVault(), runCloseHandlers(), errorMiddleware(), registerHealth() (+23 more)

### Community 10 - "changes/index.ts"
Cohesion: 0.07
Nodes (32): BLOCK_TEXT, changesFromSteps(), Interval, isBinaryPatch(), isInside(), pad(), PERSONAL, realSync() (+24 more)

### Community 11 - "Palette.tsx"
Cohesion: 0.08
Nodes (38): ICONS, folderHint(), highlight(), HIT_GROUP, Item, PaletteInner(), choose(), onKey() (+30 more)

### Community 12 - "engine.ts"
Cohesion: 0.07
Nodes (35): AlwaysRule, PermissionUpdate, RESTART_ERROR, cardDataFile(), CardDataRecord, FALLBACK_SIZE, finite(), isObject() (+27 more)

### Community 13 - "NodeView.tsx"
Cohesion: 0.11
Nodes (35): edgeVisual(), useGroupBar(), useBoard(), Edge, EdgeLabels, EdgeLayer, EdgeProps, EdgeView() (+27 more)

### Community 14 - "ref_shared_types"
Cohesion: 0.10
Nodes (30): assistantPrompt(), composePrompt(), historyContext(), QUEUE_OPTIONS_FILE, RecentItem, SLOT_WAIT_LABEL, StoredQueueOpts, PLACE_GAP (+22 more)

### Community 15 - "displayName"
Cohesion: 0.11
Nodes (32): Column(), Compare(), Broadcast(), send(), CardRow(), Focus, FocusBar(), FocusBoard() (+24 more)

### Community 16 - "useChats"
Cohesion: 0.11
Nodes (32): notify(), openCanvasesShowing(), registerShellHandlers(), revealOnCanvas(), useAttention(), InboxLike, useInboxMaybe, useShellActivity() (+24 more)

### Community 17 - "CanvasView.tsx"
Cohesion: 0.13
Nodes (33): getEdgeMenuItems(), onContextMenu(), onDrop(), onPaste(), edgeMenuItems(), Gesture, icon(), addFrame() (+25 more)

### Community 18 - "server/context.ts"
Cohesion: 0.08
Nodes (19): Bus, BusEventName, BusEvents, Config, CLOSE_TIMEOUT_MS, closers, createContext(), QueuedItem (+11 more)

### Community 19 - "canvas/store.ts"
Cohesion: 0.08
Nodes (25): CanvasView(), isObj(), isValidEdge(), isValidNode(), num(), ParsedCanvas, readCanvas(), Rejected (+17 more)

### Community 20 - "Board"
Cohesion: 0.09
Nodes (28): takePendingReveal(), Board(), autoScroll(), tick(), begin(), curView(), isBackground(), onCopy() (+20 more)

### Community 21 - "sessions.ts"
Cohesion: 0.10
Nodes (9): IDLE_MS, loadPty(), MAX_SESSIONS, Proc, PtyModule, require, SessionRegistry, shellCommand() (+1 more)

### Community 22 - "toast"
Cohesion: 0.20
Nodes (29): DUPLICABLE, entryMenu(), newSubmenu(), rootMenu(), SUB_KINDS, busyChatBelow(), copyPath(), createEntry() (+21 more)

### Community 23 - "HttpError"
Cohesion: 0.11
Nodes (19): EFFORTS, parseAttachments(), parseVia(), PERMISSIONS, registerAgents(), VIA_KINDS, DEFAULT_NODE_SIZE, HttpError (+11 more)

### Community 24 - "writeJson"
Cohesion: 0.14
Nodes (8): memberOf(), writeJson(), displayName(), kindOfPath(), normalizeVaultPath(), sortChildren(), Vault, build()

### Community 25 - "tabs.ts"
Cohesion: 0.14
Nodes (20): PathBar(), TAB_TYPE, TabItemProps, PaneView(), isConnected(), onConnectionChange(), MobileShell(), useOffline() (+12 more)

### Community 26 - "Composer.tsx"
Cohesion: 0.11
Nodes (25): atCandidates(), COMMANDS, Composer(), clearAll(), messageFromState(), onKeyDown(), runCommand(), submit() (+17 more)

### Community 27 - "overlays.tsx"
Cohesion: 0.11
Nodes (23): COUNTS, NewFocusDialog(), create(), openNewFocus(), when(), withFocus(), activeFocus(), activeFolder() (+15 more)

### Community 28 - "Thread.tsx"
Cohesion: 0.12
Nodes (25): Block, Markdown, AssistantMessage, Changes(), act(), CopyBtn(), Fold(), Footer() (+17 more)

### Community 29 - "livePreview.ts"
Cohesion: 0.08
Nodes (18): inlineMatches(), MAX_INLINE_CHARS, build(), bullet, BulletWidget, CODE_NODES, decorations, dim (+10 more)

### Community 30 - "permissions.ts"
Cohesion: 0.11
Nodes (26): ruleFor(), ruleMatches(), classifyCommand(), classifyPart(), CommandClass, commandDecision(), decisionLabel(), EDIT_TOOLS (+18 more)

### Community 31 - "TurnSink"
Cohesion: 0.12
Nodes (4): AskRequest, TurnHandle, TurnInput, TurnSink

### Community 32 - "schedules/index.ts"
Cohesion: 0.13
Nodes (12): intervalMs(), isFile(), isSchedule(), MAX_SCHEDULES, MAX_TRIES, MIN_INTERVAL_MS, registerSchedules(), RETRY_MS (+4 more)

### Community 33 - "canvas/api.ts"
Cohesion: 0.08
Nodes (18): decorations, EdgeDecoration, EdgeMenuContext, EdgeMenuProvider, edgeMenus, EdgeVisual, FlowVisuals, groupBarListeners (+10 more)

### Community 34 - "FlowBar.tsx"
Cohesion: 0.15
Nodes (22): chatsOf(), FlowBar(), call(), fmtCost(), fmtTime(), ic, KIND_LABEL, LogPanel() (+14 more)

### Community 35 - "claude.ts"
Cohesion: 0.15
Nodes (19): base(), clipDetail(), clipOutput(), commandHead(), host(), labelForTool(), OUTPUT_LIMIT, short() (+11 more)

### Community 36 - "menus.tsx"
Cohesion: 0.21
Nodes (21): BriefDialog(), BudgetDialog(), save(), currentFlow(), Dialog(), Every, mountOverlay(), openBrief() (+13 more)

### Community 37 - "registry.ts"
Cohesion: 0.13
Nodes (15): useEntry(), registerEntryActions(), FallbackView(), formatSize(), Zoom, getView(), registerFallbackView(), registerView() (+7 more)

### Community 38 - "ref_react"
Cohesion: 0.17
Nodes (15): App(), Inner(), take(), LinkProjectDialog(), Palette(), SettingsDialog(), closeLinkDialog(), PaletteMode (+7 more)

### Community 39 - "flow/state.ts"
Cohesion: 0.17
Nodes (21): applyFlowEvent(), chatWorking(), EMPTY, flowKey(), FlowLive, isShown(), lastDone(), lightEdge() (+13 more)

### Community 40 - "markdown.tsx"
Cohesion: 0.12
Nodes (13): Lru, renderCached(), blockCache, clearBlockCache(), code(), esc(), LANGS, loadImage() (+5 more)

### Community 41 - "geometry.ts"
Cohesion: 0.17
Nodes (20): end(), onMove(), onPointerUp(), center(), contains(), edgeEnds(), EdgeGeometry, groupMembers() (+12 more)

### Community 42 - "SettingsDialog.tsx"
Cohesion: 0.23
Nodes (19): AboutSection(), ChatsSection(), Head(), Inner(), labelOf(), LookSection(), NotifySection(), toggle() (+11 more)

### Community 43 - "CanvasStore"
Cohesion: 0.21
Nodes (5): getGroupMenuItems(), nodeMenuItems(), Öffentliche Schnittstelle (`web/src/canvas/api.ts`), CanvasStore, reapplyRects()

### Community 44 - "NoteView.tsx"
Cohesion: 0.17
Nodes (16): applyExternal(), clearMod(), codeLanguages, Counts, external, nf, NoteView(), keepMine() (+8 more)

### Community 45 - "ws.ts"
Cohesion: 0.16
Nodes (13): wsUrl(), connect(), Handler, handlers, setConnected(), StatusHandler, statusHandlers, theme (+5 more)

### Community 47 - "Pending.tsx"
Cohesion: 0.18
Nodes (14): PendingCards(), PendingScope, PermissionCard(), deny(), onKey(), QuestionBlock(), QuestionCard(), answers() (+6 more)

### Community 48 - "tessera-ctl.mjs"
Cohesion: 0.19
Nodes (13): api(), BASE, commands, CtlError, findCanvasesShowing(), lastAssistant(), main(), need() (+5 more)

### Community 49 - "api"
Cohesion: 0.20
Nodes (12): api, QrCode(), getRemote(), RemoteDevice, RemoteInfoPlus, setRemote(), unpairDevice(), clock() (+4 more)

### Community 50 - "store/vault.ts"
Cohesion: 0.13
Nodes (10): echoes, echoKey(), flushAllSaves(), flushSave(), indexTree(), inflight, listeners, markEcho() (+2 more)

### Community 52 - "skills/index.ts"
Cohesion: 0.24
Nodes (13): CLAUDE_PREFIX, claudeSkillsDir(), needsQuotes(), parseSkillFile(), readClaudeSkills(), readOwn(), registerSkills(), seed() (+5 more)

### Community 53 - "canvas/context.ts"
Cohesion: 0.12
Nodes (6): SelectionBox, At, BoardApi, BoardContext, Pointer, ResizeDir

### Community 54 - "FilesPanel.tsx"
Cohesion: 0.23
Nodes (14): absolutePath(), ChatLink(), copy(), dragFile(), entryMenu(), FilesPanel(), activate(), keys() (+6 more)

### Community 56 - "chats.ts"
Cohesion: 0.17
Nodes (12): remapPath(), applyServerEvent(), ChatLive, deriveStatus(), EMPTY, FillRequest, moveLive(), remapKeys() (+4 more)

### Community 58 - "CardView.tsx"
Cohesion: 0.21
Nodes (10): resolvedTheme(), useFileText(), CardTokens, deliverFromCard(), findAssistantChat(), readTokens(), TOKEN_VARS, CardView() (+2 more)

### Community 59 - "util.ts"
Cohesion: 0.18
Nodes (13): UserMessage, Tile(), chatToMarkdown(), cost, COUNT_LABEL, EFFORT_LABEL, isImagePath(), nf1 (+5 more)

### Community 60 - "test-entry.tsx"
Cohesion: 0.22
Nodes (8): Dock(), FilePicker(), close(), pick(), clampWidth(), useDock, Page(), params

### Community 61 - "store/settings.ts"
Cohesion: 0.18
Nodes (9): ACCENTS, applySettings(), Extra, EXTRA_KEYS, inkFor(), norm(), readExtra(), SettingsState (+1 more)

### Community 62 - "CodeEditor.tsx"
Cohesion: 0.17
Nodes (5): CodeEditor(), external, flash, flashField, languageFor()

### Community 63 - "scope.ts"
Cohesion: 0.31
Nodes (9): registerDockCommands(), activePathOf(), currentScope(), projectOf(), Scope, scopeFor(), useActivePath(), useScope() (+1 more)

### Community 64 - "ViewerPanel.tsx"
Cohesion: 0.23
Nodes (11): fileKey(), ViewerFile, FileEditor(), reloadTheirs(), IMAGE_EXT, Load, openInEditor(), pendingWrites (+3 more)

### Community 65 - "Tiles"
Cohesion: 0.22
Nodes (11): Tiles(), end(), even(), gutter(), start(), flattenSizes(), Grid, Layout (+3 more)

### Community 66 - "codeTheme.ts"
Cohesion: 0.21
Nodes (6): codeTheme, highlight, theme, editorTheme, highlight, noteTheme

### Community 67 - "TerminalPanel.tsx"
Cohesion: 0.29
Nodes (8): dim(), Status, TermView(), TermViewMemo(), monoFont(), resolve(), termTheme(), c()

### Community 68 - "lib/api.ts"
Cohesion: 0.20
Nodes (7): ApiError, ChatVia, FsListing, PlaceRequest, request(), SendResult, fetchDiff()

### Community 69 - "Provider"
Cohesion: 0.20
Nodes (4): CodexProvider, DemoProvider, findExecutable(), Provider

### Community 70 - "demo.ts"
Cohesion: 0.29
Nodes (9): counterCard(), DemoDeps, go(), allowed(), say(), step(), wait(), speed() (+1 more)

### Community 71 - "usage/index.ts"
Cohesion: 0.31
Nodes (9): add(), bucket(), buildUsageReport(), byCost(), cache, dayKey(), registerUsage(), Turn (+1 more)

### Community 73 - "urls.ts"
Cohesion: 0.27
Nodes (10): normalizeUrl(), autoLoadImage(), embeddable(), escAttr(), Here, imageHtml(), isLoop(), openExternal() (+2 more)

### Community 74 - "attachments.ts"
Cohesion: 0.18
Nodes (5): joinPath(), Att, AttState, EXT, useAttachments

### Community 75 - "ProjectStore"
Cohesion: 0.29
Nodes (3): isInside(), resolveTermCwd(), ProjectStore

### Community 76 - "files-store.ts"
Cohesion: 0.22
Nodes (5): empty(), FilesState, Touched, Tree, useFiles

### Community 77 - "ErrorBoundary"
Cohesion: 0.22
Nodes (4): ErrorBoundary, ErrorRound(), Props, State

### Community 78 - "note/commands.ts"
Cohesion: 0.25
Nodes (4): keys, noteCommands, wrap(), wrapOnType

### Community 79 - "Dock.tsx"
Cohesion: 0.31
Nodes (6): TABS, DOCK_DEFAULT, DOCK_MAX, DOCK_MIN, DockTab, TermRef

### Community 80 - "attachCanvasTouch"
Cohesion: 0.39
Nodes (8): attachCanvasTouch(), center(), onBackground(), onEnd(), onMove(), onPointerDown(), onStart(), wheel()

### Community 81 - "MenuList"
Cohesion: 0.42
Nodes (8): closeMenu(), isItem(), Menu(), MenuList(), buttons(), focusItem(), onKeyDown(), openSub()

### Community 82 - "ImageView"
Cohesion: 0.36
Nodes (6): ImageView(), current(), fitScale(), local(), onDoubleClick(), zoomTo()

### Community 84 - "getCanvasStore"
Cohesion: 0.36
Nodes (8): useCanvasDoc(), useCanvasSelection(), stepOf(), visit(), tidyFlow(), flowEdges(), flowMembers(), getCanvasStore()

### Community 85 - "Karten bauen: die Brücke"
Cohesion: 0.29
Nodes (6): CardRequest, CardResponse, Karten bauen: die Brücke, Kopierbarer Helfer, Nachrichten, Regeln

### Community 86 - "canUseTool"
Cohesion: 0.33
Nodes (4): canUseTool(), denial(), gate(), summaryFor()

### Community 88 - "CanvasNodeBase"
Cohesion: 0.40
Nodes (5): CanvasFileNode, CanvasGroupNode, CanvasLinkNode, CanvasNodeBase, CanvasTextNode

## Knowledge Gaps
- **9 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `HttpError` connect `HttpError` to `FlowEngine`, `access.ts`, `worktree.ts`, `schedules/index.ts`, `ChatRuntime`, `project/index.ts`, `server/index.ts`, `changes/index.ts`, `ProjectStore`, `engine.ts`, `ref_shared_types`, `server/context.ts`, `skills/index.ts`, `writeJson`?**
  _High betweenness centrality (0.036) - this node is a cross-community bridge._
- **Should `FlowEngine` be split into smaller, more focused modules?**
  _Cohesion score 0.07686414708886619 - nodes in this community are weakly interconnected._
- **Why does `DockState` connect `DockState` to `Dock.tsx`?**
  _High betweenness centrality (0.033) - this node is a cross-community bridge._
- **Should `access.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.05052631578947368 - nodes in this community are weakly interconnected._
- **Why does `toast()` connect `toast` to `DiffPanel.tsx`, `SchedulesPanel.tsx`, `Palette.tsx`, `NodeView.tsx`, `displayName`, `CanvasView.tsx`, `canvas/store.ts`, `Composer.tsx`, `overlays.tsx`, `Thread.tsx`, `FlowBar.tsx`, `menus.tsx`, `registry.ts`, `ref_react`, `flow/state.ts`, `SettingsDialog.tsx`, `CanvasStore`, `Pending.tsx`, `api`, `FilesPanel.tsx`, `CardView.tsx`, `ViewerPanel.tsx`, `TerminalPanel.tsx`, `attachments.ts`?**
  _High betweenness centrality (0.025) - this node is a cross-community bridge._
- **Should `worktree.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.058596491228070174 - nodes in this community are weakly interconnected._
- **Should `DiffPanel.tsx` be split into smaller, more focused modules?**
  _Cohesion score 0.056338028169014086 - nodes in this community are weakly interconnected._