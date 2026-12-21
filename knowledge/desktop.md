# Desktop, Windows and operations
## Screen observation and control
src/screen.js routes screen look, screen actions and workflow operations. The screen modules combine screenshots, Windows UI information, a planner, and mouse or keyboard helpers. A screen look can use the configured vision route. Observation and control use different paths. A click result only establishes what the action tool recorded. Use a fresh look to verify a resulting screen state. The desktop rim indicates availability, active control or errors. The owner can interrupt control.

## Workflows and schedules
src/screen/workflows.js stores recorded routines and their metadata. Recording captures deliberate actions for playback. src/screen/player.js runs saved workflows with checks and stops. Steps involving passwords can pause for the owner to type them. The scheduler checks enabled workflow schedules in the background. Check the outcome before re-running a workflow that may have applied some steps already.

## Commands, files and jobs
src/tools.js provides file, process, command and job tools. Long-running programs can be started as background jobs and checked through job status. A job ID and its status differ from a finished result. src/proc-tree.js supports process tracking and cleanup. Use dedicated file reads when the path is known. Use the audit log to see which tool ran, who approved it and what came back.

## Sensors, network and desktop window
src/machine.js collects hardware and process readings, stores sensor history and tracks alerts. src/home.js supplies home network and security reporting. The machine and network tools expose status, history and diagnostics. Monitor data reflects the PC and all processes running on it. src/gui-link.js connects the bot with the desktop window, sends status and events and accepts window requests. Logs and Analytics track the assistant process, while the machine view tracks the host.
