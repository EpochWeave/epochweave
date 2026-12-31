# EpochWeave

EpochWeave is a platform for building business systems without writing code for each client. You describe what a business keeps
records of, the steps its work goes through, who may do what, the sums, the documents and the reports. The platform draws the
screens, checks every change, and runs it. A salon, a laundry and an equipment hire yard are three set-ups of the same code.

It is used today to build and hand over systems for clients in Kenya. What works, what does not yet, and what is needed before the
first client goes live: [docs/status.md](docs/status.md).

## The ideas to know first

| Word            | Meaning                                                                                                                |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Workspace       | One client's system: its own data, people, look and set-up, kept apart from every other one                            |
| Metadata        | The set-up of a workspace, stored as data: objects, fields, stages, calculations, workflows, reports, documents, pages |
| Builder         | The screens where a person makes and changes that set-up                                                               |
| Module          | A ready set-up that can be installed in any workspace, such as accounting                                              |
| Interface       | A page with a look of its own, such as a till, that is matched to a client's objects and fields                        |
| Command         | One thing the system can do. The screens, the API, workflows and the AI assistant all use the same commands            |
| Change pipeline | The one way to change a set-up: it is checked, applied as a new version, and can be rolled back                        |

A feature for one client is never written into the code. If a client needs something the platform cannot do, it becomes a general
building block that any workspace can use.

## Run it on your computer

You need Node 24, pnpm, Docker, and Rust (stable, with the `wasm32-unknown-unknown` target) for the calculation engine.

```sh
pnpm install
pnpm infra:up        # Postgres, OpenFGA (permissions) and file storage, in Docker
pnpm kernel:build    # the calculation engine
```

Start the API, the worker and the web app, each in its own terminal. The first two need these settings:

```sh
export DATABASE_OWNER_URL=postgres://ew_owner:ew_owner_dev@localhost:55432/epochweave
export DATABASE_SYSTEM_URL=postgres://ew_system:ew_system_dev@localhost:55432/epochweave
export DATABASE_APP_URL=postgres://ew_app:ew_app_dev@localhost:55432/epochweave
export OPENFGA_URL=http://localhost:58080
export MODULE_REGISTRY=modules
export SECRETS_KEYS="k1:$(openssl rand -base64 32)"   # keep the same value, or saved connection keys cannot be read again
export FILES_ENDPOINT=http://localhost:58333 FILES_BUCKET=epochweave-files FILES_REGION=auto
export FILES_ACCESS_KEY_ID=ew_dev FILES_SECRET_ACCESS_KEY=ew_dev_secret

pnpm nx serve api
pnpm nx serve worker
pnpm nx serve web    # http://localhost:5173, then sign up
```

## Check a change

```sh
pnpm gates           # types, lint and tests of everything
pnpm check           # licences, forbidden imports, and that no business rule is in the engine
pnpm nx run web:e2e  # journeys in a browser at phone size
```

The same checks run on every pull request.

## Where things are

| Folder        | What is in it                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------------ |
| `apps/`       | What runs: the API, the worker, the web app, the staff console, and the owner of the tables      |
| `libs/`       | The platform itself, in small libraries. Each has a README                                       |
| `modules/`    | Installable modules, and small ones that only tests use ([modules/README.md](modules/README.md)) |
| `interfaces/` | Published pages: a listing with bookings, and a point of sale                                    |
| `connectors/` | Descriptions of outside services such as M-Pesa and Slack                                        |
| `infra/`      | The local stack, and everything to run it on a server                                            |
| `tools/`      | Generators, checks, backup and load scripts                                                      |
| `docs/`       | Guides, decisions and specifications ([docs/README.md](docs/README.md))                          |

Rules for writing code here, for people and for AI agents: [AGENTS.md](AGENTS.md).
