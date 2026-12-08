const MINUTE_MS = 60000;
const FIELD_NAMES = new Set(['schedule', 'deadline', 'estimate', 'tags']);

function nameKey(name) {
  return name.trim().normalize('NFC').toLowerCase();
}

function parseDate(value) {
  const date = new Date(value + 'T12:00:00.000Z');
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function parseEstimate(value) {
  const parts = value.match(/^(?:(\d+)\s*h\s*)?(?:(\d+)\s*m)?$/i);
  if (!parts || !(parts[1] || parts[2])) return undefined;
  const milliseconds = (Number(parts[1] || 0) * 60 + Number(parts[2] || 0)) * MINUTE_MS;
  return Number.isSafeInteger(milliseconds) ? milliseconds : undefined;
}

function parseProject(source) {
  const project = { title: '', tasks: [] };
  const errors = [];
  const addError = (line, message) => errors.push(`Line ${line}. ${message}`);
  let parent;
  let task;
  let fence;
  const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/);

  for (const [index, value] of lines.entries()) {
    const line = index + 1;
    const text = value.trim();
    const fenceMatch = value.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);

    if (fence) {
      task.noteLines.push(value);
      if (fenceMatch?.[1][0] === fence.marker && fenceMatch[1].length >= fence.length &&
          !fenceMatch[2].trim()) {
        fence = undefined;
      }
      continue;
    }

    const heading = value.match(/^ {0,3}(#{1,3})(?:[ \t]+(.*)|[ \t]*)$/);
    if (heading) {
      const level = heading[1].length;
      const title = (heading[2] ?? '').trim();
      if (!title) {
        addError(line, 'Give this heading a name.');
        continue;
      }
      if (level === 1) {
        if (project.title) addError(line, 'Use one project heading beginning with #.');
        else project.title = title;
        continue;
      }
      if (!project.title) {
        addError(line, 'Add the project heading (# Project name) before your tasks.');
        continue;
      }
      if (level === 3 && !parent) {
        addError(line, 'Add a parent task heading (## Task name) above this subtask.');
        continue;
      }
      task = { title, line, noteLines: [], fields: new Set(), children: [], atFields: true };
      if (level === 2) {
        project.tasks.push(task);
        parent = task;
      } else {
        parent.children.push(task);
      }
      continue;
    }

    if (!task) {
      if (text) addError(line, 'Put this text under a task heading so it can be saved as a note.');
      continue;
    }

    const field = task.atFields && value.match(/^([a-zA-Z]+):[ \t]*(.*)$/);
    const key = field && field[1].toLowerCase();
    if (key && FIELD_NAMES.has(key)) {
      const setting = field[2].trim();
      if (task.fields.has(key)) {
        addError(line, `Use ${field[1]} once per task.`);
        continue;
      }
      task.fields.add(key);
      if (key === 'estimate') {
        task.timeEstimate = parseEstimate(setting);
        if (task.timeEstimate === undefined) addError(line, 'Use an estimate like 45m or 1h 30m.');
      } else if (key === 'tags') {
        const tags = setting.split(',').map((tag) => tag.trim()).filter(Boolean);
        if (!tags.length) addError(line, 'Write one or more comma-separated tag names.');
        task.tags = [...new Map(tags.map((tag) => [nameKey(tag), tag])).values()];
      } else if (!parseDate(setting)) {
        addError(line, 'Use a valid calendar date in YYYY-MM-DD format.');
      } else if (key === 'schedule') {
        task.dueDay = setting;
      } else {
        task.deadlineDay = setting;
      }
      continue;
    }

    task.atFields = false;
    task.noteLines.push(value);
    if (fenceMatch) fence = { marker: fenceMatch[1][0], length: fenceMatch[1].length, line };
  }

  if (fence) addError(fence.line, 'Close this code block before the end of the file.');
  if (!project.title) errors.push('Start with a project heading, such as # My project.');
  if (!project.tasks.length) errors.push('Add at least one task heading, such as ## First task.');

  for (const parentTask of project.tasks) {
    if (parentTask.children.length && parentTask.timeEstimate > 0) {
      addError(parentTask.line, 'Put estimates on the subtasks. Their estimates make up the parent total.');
    }
    for (const child of parentTask.children) {
      if (child.tags?.length) addError(child.line, 'Put tags on the parent task. This app version has no separate subtask tags.');
    }
  }

  const finishTask = (draft) => ({
    title: draft.title,
    line: draft.line,
    notes: draft.noteLines.join('\n').trim(),
    tags: draft.tags ?? [],
    timeEstimate: draft.timeEstimate ?? 0,
    dueDay: draft.dueDay,
    deadlineDay: draft.deadlineDay,
    children: draft.children.map(finishTask),
  });
  if (errors.length) return { errors };
  return { project: { title: project.title, tasks: project.tasks.map(finishTask) } };
}

function formatDuration(milliseconds) {
  const minutes = Math.round(milliseconds / MINUTE_MS);
  if (minutes < 60) return `${minutes}m`;
  const remainder = minutes % 60;
  return `${Math.floor(minutes / 60)}h${remainder ? ` ${remainder}m` : ''}`;
}

function summarizeProject(project) {
  const subtasks = project.tasks.flatMap((task) => task.children);
  const allTasks = [...project.tasks, ...subtasks];
  return {
    tasks: project.tasks.length,
    subtasks: subtasks.length,
    estimate: allTasks.reduce((total, task) => total + task.timeEstimate, 0),
  };
}

function createImportJob() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const token = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { token, projectId: undefined, finished: false, tasks: new Map() };
}

async function importProject(api, project, job, showProgress) {
  if (job.finished) throw new Error('This project has already been imported.');
  const existing = await api.getAppState();
  const projects = Object.values(existing.projects).filter(Boolean);
  const sameTitle = projects.filter((item) => nameKey(item.title) === nameKey(project.title));
  if (sameTitle.some((item) => item.id !== job.projectId)) {
    throw new Error(`A project named “${project.title}” already exists. Change the first heading to import a new project.`);
  }
  if (job.projectId && !sameTitle.some((item) => item.id === job.projectId)) {
    throw new Error('The previous import project was renamed or removed. Check Projects before trying again.');
  }
  job.projectId ??= await api.addProject({ title: project.title });
  const projectId = job.projectId;
  const taskByTitle = new Map(Object.values(existing.tasks)
    .filter((task) => task?.projectId === projectId)
    .map((task) => [task.title, task]));
  const tagsByName = new Map(Object.values(existing.tags).filter(Boolean)
    .map((tag) => [nameKey(tag.title), tag.id]));
  const expected = new Map();
  const summary = summarizeProject(project);
  const total = summary.tasks + summary.subtasks;
  let finishedCount = 0;

  async function addTask(task, parentId) {
    const tagIds = [];
    for (const tag of task.tags) {
      const key = nameKey(tag);
      if (!tagsByName.has(key)) tagsByName.set(key, await api.addTag({ title: tag }));
      tagIds.push(tagsByName.get(key));
    }

    const placeholder = `Project import ${job.token} item ${task.line}`;
    const lastId = job.tasks.get(task.line);
    const saved = lastId ? existing.tasks[lastId] : taskByTitle.get(placeholder);
    if (lastId && (!saved || saved.projectId !== projectId ||
        (saved.parentId ?? undefined) !== parentId)) {
      throw new Error(`“${task.title}” moved out of the import project or was removed. Check the app before retrying.`);
    }
    const id = saved?.id ?? await api.addTask({
      title: placeholder,
      projectId,
      ...(parentId ? { parentId } : {}),
      ...(task.dueDay ? { dueDay: task.dueDay } : {}),
      tagIds,
      timeEstimate: task.timeEstimate,
    });
    job.tasks.set(task.line, id);

    // In Super Productivity 19.1, title-only updates parse task shortcuts.
    // Set the title and notes together to keep #, @ and + in the literal title.
    if (!saved || saved.title === placeholder) {
      await api.updateTask(id, {
        title: task.title,
        notes: task.notes,
        ...(task.deadlineDay ? { deadlineDay: task.deadlineDay } : {}),
      });
    }
    expected.set(id, { ...task, parentId, tagIds });
    showProgress(++finishedCount, total);
    return id;
  }

  const parents = [];
  const childrenByParent = new Map();
  for (const task of project.tasks) {
    const id = await addTask(task);
    parents.push(id);
    const children = [];
    for (const child of task.children) children.push(await addTask(child, id));
    if (children.length) childrenByParent.set(id, children);
  }

  const state = await api.getAppState();
  for (const [id, task] of expected) {
    const actual = state.tasks[id];
    if (!actual || actual.projectId !== projectId || actual.title !== task.title ||
        (actual.parentId ?? undefined) !== task.parentId ||
        (actual.notes ?? '') !== task.notes ||
        (actual.dueDay ?? undefined) !== task.dueDay ||
        (actual.deadlineDay ?? undefined) !== task.deadlineDay ||
        (!task.children.length && actual.timeEstimate !== task.timeEstimate) ||
        task.tagIds.some((tag) => !actual.tagIds.includes(tag))) {
      throw new Error(`Could not verify “${task.title}” in Super Productivity. Check the imported project before retrying.`);
    }
  }

  for (const [id, desired] of childrenByParent) {
    const current = state.tasks[id].subTaskIds;
    if (desired.some((childId) => !current.includes(childId))) {
      throw new Error(`The subtasks for “${state.tasks[id].title}” could not be verified.`);
    }
    const ordered = [...desired, ...current.filter((childId) => !desired.includes(childId))];
    if (ordered.some((childId, index) => childId !== current[index])) {
      await api.reorderTasks(ordered, id, 'task');
    }
  }
  const current = state.projects[projectId]?.taskIds ?? [];
  if (parents.some((id) => !current.includes(id))) throw new Error('Could not verify the order of the top-level tasks.');
  const ordered = [...parents, ...current.filter((id) => !parents.includes(id))];
  if (ordered.some((id, index) => id !== current[index])) {
    await api.reorderTasks(ordered, projectId, 'project');
  }

  job.finished = true;
  return summary;
}
