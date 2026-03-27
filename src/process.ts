import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function shellEscape(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export async function runShellCommand(cmd: string[], cwd: string): Promise<{ stdout: string; stderr: string }> {
  const command = cmd.map(shellEscape).join(" ");
  const result = await execFileAsync("/bin/zsh", ["-lc", command], {
    cwd,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024
  });

  return {
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? ""
  };
}

export async function runStreamingCommand(
  cmd: string[],
  cwd: string,
  handlers: {
    onStdoutLine?: (line: string) => void;
    onStderrLine?: (line: string) => void;
  } = {}
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd[0]!, cmd.slice(1), {
      cwd,
      stdio: ["ignore", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";
    let stdoutBuffer = "";
    let stderrBuffer = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", chunk => {
      stdout += chunk;
      stdoutBuffer += chunk;

      let newlineIndex = stdoutBuffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = stdoutBuffer.slice(0, newlineIndex).replace(/\r$/, "");
        handlers.onStdoutLine?.(line);
        stdoutBuffer = stdoutBuffer.slice(newlineIndex + 1);
        newlineIndex = stdoutBuffer.indexOf("\n");
      }
    });

    child.stderr.on("data", chunk => {
      stderr += chunk;
      stderrBuffer += chunk;

      let newlineIndex = stderrBuffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = stderrBuffer.slice(0, newlineIndex).replace(/\r$/, "");
        handlers.onStderrLine?.(line);
        stderrBuffer = stderrBuffer.slice(newlineIndex + 1);
        newlineIndex = stderrBuffer.indexOf("\n");
      }
    });

    child.on("error", reject);

    child.on("close", code => {
      if (stdoutBuffer.length > 0) {
        handlers.onStdoutLine?.(stdoutBuffer.replace(/\r$/, ""));
      }
      if (stderrBuffer.length > 0) {
        handlers.onStderrLine?.(stderrBuffer.replace(/\r$/, ""));
      }

      resolve({
        stdout,
        stderr,
        exitCode: code ?? 0
      });
    });
  });
}
