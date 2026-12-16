Set objShell = CreateObject("Wscript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
args = ""
For i = 1 To WScript.Arguments.Count
  args = args & " " & WScript.Arguments(i - 1)
Next
ps = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & scriptDir & "\manager-gui.ps1""" & args
objShell.Run ps, 0, False
