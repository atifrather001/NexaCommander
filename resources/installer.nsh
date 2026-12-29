; Adds "Compare with NexaCommander" to File Explorer's right-click menu for files and folders,
; for the person installing, and takes it away again on uninstall.
!macro customInstall
  WriteRegStr HKCU "Software\Classes\*\shell\NexaCommanderCompare" "" "Compare with NexaCommander"
  WriteRegStr HKCU "Software\Classes\*\shell\NexaCommanderCompare" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  WriteRegStr HKCU "Software\Classes\*\shell\NexaCommanderCompare\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --compare "%1"'
  WriteRegStr HKCU "Software\Classes\Directory\shell\NexaCommanderCompare" "" "Compare with NexaCommander"
  WriteRegStr HKCU "Software\Classes\Directory\shell\NexaCommanderCompare" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  WriteRegStr HKCU "Software\Classes\Directory\shell\NexaCommanderCompare\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --compare "%1"'
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\*\shell\NexaCommanderCompare"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\NexaCommanderCompare"
!macroend
