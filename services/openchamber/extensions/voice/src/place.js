// Where a new chat starts. Pure functions, covered by test/place.test.js.

const trim = (path) => path.replace(/(?<=.)\/+$/, '')
const holds = (parent, folder) => folder === trim(parent) || folder.startsWith(`${trim(parent)}/`)

/** { projectId, name } of the nearest project or worktree a folder belongs to, or null. A worktree can be outside of its project. */
export function ownerOf(directory, projects, worktrees = []) {
  const folder = trim(directory)
  const owners = [
    ...projects.map(({ id, name, directory }) => ({ projectId: id, name, directory })),
    ...worktrees.map(({ directory, name, project }) => ({ projectId: project.id, name: `${project.name}, ${name}`, directory })),
  ]
  const [nearest] = owners.filter((entry) => holds(entry.directory, folder)).sort((a, b) => trim(b.directory).length - trim(a.directory).length)
  return nearest ? { projectId: nearest.projectId, name: nearest.name } : null
}

/**
 * The project or worktree chosen in OpenChamber, else the only project. Null: the user has to choose.
 * OpenChamber gives a folder of its own when no project is chosen there.
 */
export function newChatPlace({ directory, projects, worktrees }) {
  const owner = directory && ownerOf(directory, projects, worktrees)
  if (owner) return { directory, ...owner }
  if (projects.length !== 1) return null
  const [{ id, name, directory: only }] = projects
  return { directory: only, projectId: id, name }
}
