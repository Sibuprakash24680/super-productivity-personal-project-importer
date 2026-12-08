# Personal Project Importer for Super Productivity

Plan a project in one Markdown file, preview it, and create it from the Super Productivity sidebar. The importer supports parent tasks, subtasks, scheduled dates, deadlines, time estimates, notes, and tags on parent tasks.

## Install

1. Download the plugin ZIP from the repository's Releases page.
2. Open **Settings → Plugins** in Super Productivity desktop 19.1.0 or newer and choose the ZIP using the install-from-file control.
3. Enable **Personal Project Importer** if needed, then open it from the sidebar.

## Import a project

1. Edit the [example Markdown file](example-project.md). Use `#` for the project, `##` for each task or phase, and `###` for subtasks.
2. Add optional metadata directly below a task heading. Dates use `YYYY-MM-DD`, estimates accept formats such as `45m` or `1h 30m`, and tags are comma-separated. Leave a blank line before the notes.
3. Choose the file or paste its contents into the editor. Select **Preview**, check the hierarchy and dates, then select **Create project**.

Use a unique project name for each import. Super Productivity rolls up estimates from subtasks, so put the estimate on each subtask when a parent has children. Put tags on the parent task. The importer reuses existing tag names and creates a new standalone project.

The plugin reads your Markdown locally and creates projects, tasks, and tags through the Super Productivity API.

## Build and test

Use Node.js 20 or newer. There are no npm dependencies.

```sh
npm test
```

The tests cover parsing, date validation, literal titles, task ordering, duplicate protection, and retry after an interrupted import. The build writes the installable files to `package/`.

On Windows, package the plugin with PowerShell.

```powershell
Compress-Archive -Path package/manifest.json,package/index.html,LICENSE -DestinationPath super-productivity-personal-project-importer.zip
```

On macOS or Linux, use the following command.

```sh
zip -j super-productivity-personal-project-importer.zip package/manifest.json package/index.html LICENSE
```

## License

[MIT](LICENSE)
