#!/usr/bin/env node
// Sign in to Antigravity CLI and connect the Antigravity Agent provider. OpenCode hides the models of a provider without a
// connection, and OpenChamber shows no sign-in button for it, so the script asks the server to run the plugin's sign-in.
import { spawnSync } from "node:child_process"
import { homedir } from "node:os"
import { setTimeout as sleep } from "node:timers/promises"

const login = spawnSync("agy", ["acp", "--login", "--app-data-dir", "opencode-agent"], { stdio: "inherit" })
if (login.status !== 0) process.exit(1)

const api = `http://127.0.0.1:${process.env.OPENCHAMBER_PORT || 3000}/api/integration/agy-agent`
const location = `?location[directory]=${encodeURIComponent(homedir())}`

async function call(path, options) {
  const response = await fetch(api + path + location, options)
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
  return (await response.json()).data
}

// The server loads plugins on the first request for a folder, so the provider can be missing for a few seconds
async function provider() {
  for (let left = 30; ; left--) {
    try {
      return await call("")
    } catch (error) {
      if (!left) throw error
      await sleep(1000)
    }
  }
}

try {
  // Another sign-in only switches the account: the plugin picks it up by itself.
  if (!(await provider()).connections.length) {
    const { attemptID } = await call("/connect/command", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ methodID: "agy-login" }),
    })
    let attempt
    do {
      await sleep(1000)
      attempt = await call(`/connect/command/${attemptID}`)
    } while (attempt.status === "pending")
    if (attempt.status !== "complete") throw new Error(attempt.message ?? attempt.status)
  }
  console.log("Antigravity Agent is connected.")
} catch (error) {
  console.error(`Signed in, but Antigravity Agent is not connected: ${error.message}`)
  process.exit(1)
}
