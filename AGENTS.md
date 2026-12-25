# Working on this repository

This repository sets up the whole environment from scratch. Anyone who follows the README must get a working stack.

- **Fix problems in the repository, not in a running container.** A new setup must never hit a problem that was already
  solved. Commands in a container are for diagnosis only: they are not a fix, and neither is a README step that asks
  the user to run one.
- **Solve the general case.** For example, a fix for cloning must work for any Git host, not only for GitHub.
- **Automate the real flow, do not bypass it.** For example, let ssh connect and record a host key instead of
  hardcoding the key.
- **Confirm a problem before fixing it.** Reproduce it first; reading the code is not enough.
- **Keep the setup idempotent.** `just run` must give the same result on empty volumes, on existing ones and when run
  again. It must not need manual cleanup or lose user data.
- **Leave to the user only what cannot be automated**, such as creating secrets or granting access in an external
  service. Describe these steps in the README.
- **Check a change on empty volumes and on an existing setup.** Use a separate Compose project for the empty one;
  never delete the volumes of a working stack.
- **Keep manual OpenChamber steps in `services/openchamber/README.md`.** Add a step only after the user has tried it and
  confirmed that it works. Give the recommended value of each setting and a way to check the result.
