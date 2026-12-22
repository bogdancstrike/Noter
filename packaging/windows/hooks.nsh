; What the installer does besides Tauri's own steps (tauri.windows.conf.json `installerHooks`).
;
; Noter is offered in "Open with" for the kinds it reads that belong to other programs: a note is
; `name.noter.html`, and Windows only looks at the last ending. It never becomes their default.

!macro NOTER_OFFER EXT
  WriteRegStr SHCTX "Software\Classes\${EXT}\OpenWithProgids" "Noter.Open" ""
!macroend

!macro NOTER_WITHDRAW EXT
  DeleteRegValue SHCTX "Software\Classes\${EXT}\OpenWithProgids" "Noter.Open"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\Noter.Open" "" "Noter"
  WriteRegStr SHCTX "Software\Classes\Noter.Open\Application" "ApplicationName" "Noter"
  WriteRegStr SHCTX "Software\Classes\Noter.Open\DefaultIcon" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\",0"
  WriteRegStr SHCTX "Software\Classes\Noter.Open\shell\open\command" "" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $\"%1$\""
  !insertmacro NOTER_OFFER ".html"
  !insertmacro NOTER_OFFER ".md"
  !insertmacro NOTER_OFFER ".markdown"
  !insertmacro NOTER_OFFER ".canvas"
  !insertmacro NOTER_OFFER ".xer"
  !insertmacro NOTER_OFFER ".pod"
  !insertmacro NOTER_OFFER ".gan"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey SHCTX "Software\Classes\Noter.Open"
  !insertmacro NOTER_WITHDRAW ".html"
  !insertmacro NOTER_WITHDRAW ".md"
  !insertmacro NOTER_WITHDRAW ".markdown"
  !insertmacro NOTER_WITHDRAW ".canvas"
  !insertmacro NOTER_WITHDRAW ".xer"
  !insertmacro NOTER_WITHDRAW ".pod"
  !insertmacro NOTER_WITHDRAW ".gan"
!macroend
