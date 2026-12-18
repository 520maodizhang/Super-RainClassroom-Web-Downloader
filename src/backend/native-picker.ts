export interface PickerCommand {
  cmd: string;
  args: string[];
}

/**
 * Build the OS-native "choose folder" command for the current platform.
 * Pure function so the exact invocation can be unit-tested without spawning.
 *
 * Why not the browser's folder picker? Web pages never receive a writable
 * absolute path (security sandbox): <input webkitdirectory> only yields file
 * handles, and showDirectoryPicker() returns an opaque handle the Bun backend
 * cannot write to. Because this tool runs as a local service, it can instead
 * ask the OS directly and hand the real absolute path back to the UI.
 */
export function buildNativePickCommand(
  platformName: string = process.platform
): PickerCommand | null {
  if (platformName === "win32") {
    // Keep the script ASCII-only to avoid codepage corruption; output is UTF-8.
    const script = [
      "Add-Type -AssemblyName System.Windows.Forms;",
      "$d = New-Object System.Windows.Forms.FolderBrowserDialog;",
      "$d.Description = 'Select download folder';",
      "$res = $d.ShowDialog();",
      "if ($res -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Write-Output $d.SelectedPath } else { Write-Output '__CANCELLED__' }"
    ].join(" ");
    return { cmd: "powershell.exe", args: ["-NoProfile", "-STA", "-Command", script] };
  }
  if (platformName === "darwin") {
    return {
      cmd: "osascript",
      args: ["-e", 'POSIX path of (choose folder with prompt "Select download folder")']
    };
  }
  if (platformName === "linux") {
    return { cmd: "zenity", args: ["--file-selection", "--directory", "--title=Select download folder"] };
  }
  return null;
}

/** Interpret process output into an absolute path / cancellation / error. */
export function parsePickerOutput(raw: string, exitCode: number, stderr: string): {
  ok: boolean;
  path?: string;
  cancelled?: boolean;
  error?: string;
} {
  const out = raw.replace(/^\uFEFF/, "").trim();
  if (exitCode !== 0) {
    if (/cancel/i.test(stderr) || /cancel/i.test(out)) return { ok: false, cancelled: true };
    return { ok: false, error: stderr.trim() || `picker exited with code ${exitCode}` };
  }
  if (!out || out === "__CANCELLED__" || /^cancel$/i.test(out)) {
    return { ok: false, cancelled: true };
  }
  const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const path = lines[lines.length - 1] ?? "";
  return path ? { ok: true, path } : { ok: false, cancelled: true };
}
