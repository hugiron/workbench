// Where a new chat starts. Pure functions, covered by test/place.test.js.

const trim = (path) => path.replace(/(?<=.)\/+$/, '')
const holds = (parent, folder) => folder === trim(parent) || folder.startsWith(`${trim(parent)}/`)

/** The name of the nearest project or worktree a folder belongs to, or null. A worktree can be outside of its project. */
export function placeName(directory, projects, worktrees = []) {
  const folder = trim(directory)
  const named = [
    ...projects,
    ...worktrees.map(({ directory, name, project }) => ({ directory, name: `${project}, ${name}` })),
  ]
  return named.filter((entry) => holds(entry.directory, folder)).sort((a, b) => trim(b.directory).length - trim(a.directory).length)[0]?.name ?? null
}

/**
 * The folder chosen on this page, else the project or worktree chosen in OpenChamber, else the only project.
 * Null: the user has to choose. OpenChamber gives a folder of its own when no project is chosen there.
 */
export function newChatPlace({ chosen, directory, projects, worktrees }) {
  if (chosen) return chosen
  const name = directory && placeName(directory, projects, worktrees)
  if (name) return { directory, name }
  return projects.length === 1 ? { directory: projects[0].directory, name: projects[0].name } : null
}
