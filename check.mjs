import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const html = await readFile(new URL('./package/index.html', import.meta.url), 'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
new vm.Script(script);
const core = await readFile(new URL('./core.js', import.meta.url), 'utf8');
const { parseProject, createImportJob, importProject, summarizeProject } =
  vm.runInNewContext(`${core}\n({ parseProject, createImportJob, importProject, summarizeProject })`, {
    crypto: webcrypto,
  });
const markdown = await readFile(new URL('./example-project.md', import.meta.url), 'utf8');
const template = parseProject(markdown).project;
assert.equal(template.title, 'My Personal Project');
assert.equal(summarizeProject(template).estimate, 120 * 60000);

const custom = '\uFEFF# Café planner\r\n\r\n## Build #literal @tomorrow +tag 30m\r\nTags: Project, Local\r\n\r\nNotes for the parent.\r\n\r\n### First run\r\nSchedule: 2028-02-29\r\nDeadline: 2028-03-01\r\nEstimate: 25m\r\n\r\n~~~markdown\r\n## Heading inside a code sample\r\n~~~\r\n\r\n## Finish and review\r\nDeadline: 2028-03-02\r\nEstimate: 1h';
const plan = parseProject(custom).project;
assert.equal(plan.tasks.length, 2);
assert.equal(plan.tasks[0].children.length, 1);
assert.match(plan.tasks[0].children[0].notes, /## Heading inside a code sample/);
assert.equal(plan.tasks[0].children[0].dueDay, '2028-02-29');
assert.equal(summarizeProject(plan).estimate, 85 * 60000);
assert.match(parseProject('# Invalid\n## A\nSchedule: 2027-02-29').errors[0], /Line 3/);
assert.match(parseProject('# Invalid\n## A\n### B\nTags: Bad').errors[0], /parent task/);
assert.match(parseProject('# Invalid\n## A\nEstimate: 30m\n### B').errors[0], /subtasks/);
assert.match(parseProject('# Invalid\n## A\nDeadline: 2027-04-01\nDeadline: 2027-04-02').errors[0], /once/);
assert.match(parseProject('# Invalid\n## A\n~~~\n## Still code').errors[0], /Close this code block/);

const live = {
  projects: { existing: { id: 'existing', title: 'Existing work', taskIds: ['untouched'] } },
  tasks: { untouched: { id: 'untouched', title: 'Existing task', projectId: 'existing' } },
  tags: { known: { id: 'known', title: 'project' } },
};
let sequence = 0;
let failOnce = true;
const api = {
  getAppState: async () => structuredClone(live),
  addProject: async (project) => {
    const id = 'p' + ++sequence;
    live.projects[id] = { ...project, id, taskIds: [] };
    return id;
  },
  addTag: async (tag) => {
    const id = 'g' + ++sequence;
    live.tags[id] = { ...tag, id };
    return id;
  },
  addTask: async (task) => {
    assert.match(task.title, /^Project import [a-f0-9]+ item \d+$/);
    const id = 't' + ++sequence;
    live.tasks[id] = { ...task, id, subTaskIds: [] };
    if (task.parentId) {
      live.tasks[task.parentId].subTaskIds.unshift(id);
      if (failOnce) {
        failOnce = false;
        throw new Error('A response was interrupted after task creation.');
      }
    } else {
      live.projects[task.projectId].taskIds.unshift(id);
    }
    return id;
  },
  updateTask: async (id, changes) => {
    assert.ok('title' in changes && 'notes' in changes);
    Object.assign(live.tasks[id], changes);
  },
  reorderTasks: async (ids, id, type) => {
    if (type === 'project') live.projects[id].taskIds = [...ids];
    else live.tasks[id].subTaskIds = [...ids];
  },
};
const beforeProject = structuredClone(live.projects.existing);
const beforeTask = structuredClone(live.tasks.untouched);
const job = createImportJob();
await assert.rejects(importProject(api, plan, job, () => {}), /interrupted/);
const result = await importProject(api, plan, job, () => {});
assert.equal(result.subtasks, 1);
const roots = live.projects[job.projectId].taskIds.map((id) => live.tasks[id]);
assert.equal(roots[0].title, 'Build #literal @tomorrow +tag 30m');
assert.equal(roots[1].title, 'Finish and review');
assert.equal(roots[1].deadlineDay, '2028-03-02');
assert.equal(roots[1].dueDay, undefined);
assert.equal(roots[0].tagIds[0], 'known');
assert.equal(live.tasks[roots[0].subTaskIds[0]].dueDay, '2028-02-29');
assert.equal(live.tasks[roots[0].subTaskIds[0]].timeEstimate, 25 * 60000);
assert.equal(Object.keys(live.tasks).length, 4);
assert.deepEqual(live.projects.existing, beforeProject);
assert.deepEqual(live.tasks.untouched, beforeTask);
await assert.rejects(importProject(api, plan, job, () => {}), /already been imported/);
await assert.rejects(importProject(api, plan, createImportJob(), () => {}), /already exists/);
console.log('Template, parsing, validation, literal titles, import, interrupted retry, ordering, and duplicate protection passed.');
