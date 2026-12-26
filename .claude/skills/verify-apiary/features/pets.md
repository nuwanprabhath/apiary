# Pets

Optional desktop pets that live on the status bar and the collapsed sidebar rail, rendered in 3D
by a worker, driven by a brain worker, and voiced by `claude -p` with each pet's own model (Haiku for a new pet unless
`pet-new-model` picks another, and always for the first pet the toggle hatches; `pet-card-model` changes it).

## Sub-features

- Enable in Settings → Pets (`setting-pets-enabled`), which hatches the first pet
  (`pet-card`, `pet-card-name`). Describe-and-generate, export (`pet-card-export`), import
  (`pet-import`).
- The pet (`pet`, `data-region` `bar` or `rail`), its 3D layers
  (`.pet-sprite[data-render="3d"] .pet-body img`), the floor (`status-bar-floor`).
- Drag to the rail (`sidebar-hide` first, then drop on `sidebar-rail`).
- Right-click menu sizes (`menuitemcheckbox`: Small 44, Medium 64, Large 92, Extra large 128 px;
  `PET_SIZE_STEPS` in `src/shared/pets/state.ts`).
- One window per pet: `PetRecord.window` is the window number; a window draws only its own pets,
  at most three in the whole app. A release outside the window calls `petDropOutside`; main reads
  the cursor and moves the pet to the window under it (`PetsState.arrival`). Settings shows
  "Window N" beside Out when several windows are known.
- Chat on click (`pet-chat-input`, `pet-chat-line`); bubbles; scenes (`SceneKind` in
  `src/shared/pets/brain.ts`: catch, tennis, share, picnic, fish, tree, drive, parachute) every
  10 to 20 minutes.
- What a pet says is about Claude's sessions only; its working, waiting and finished reactions count every
  agent's tabs (`claudeCounts` in `src/renderer/features/pets/usePetBrain.ts`).

## How to get to it (user POV)

Settings → Pets → turn on. Up to three pets are out at once.

## Driving it with launchApiary

`drives/pets.verify.ts` runs the whole enable → 3D render → chat path with a stand-in `claude`
that answers the design prompt. For a scene on demand, scenes and comments have a test seam, `petBrainOptions` in
`src/renderer/state/testSeams.ts` (ranges are `[min, max]` tuples). Seams reach the renderer only
through `APIARY_RENDERER_SEAMS` (JSON), which main puts in the window's URL; a `globalThis` property
changes nothing. Pass it at launch with `launchApiary`'s `extraEnv`, or relaunch with it:
`relaunchApiary(h, { APIARY_RENDERER_SEAMS: JSON.stringify({ petBrainOptions: { sceneEveryMs: [2000, 3000], sceneKinds: ['fish'] } }) })`,
then wait for `pet-scenery`. An unknown scene kind is dropped silently. To start with
several pets placed, write `pets.json` into the profile and relaunch, as
`scripts/screenshot/screenshot.spec.ts` does.

Proof: the pet's sprite rendered (`data-render="3d"` with its `img`, or `"drawn"` where there is
no WebGL), the pet's box sitting on `status-bar-floor`, `data-region`, and
screenshots. For "pets stand apart", compare boxes: no two overlap by more than the personal-space
rule in `src/shared/pets/brain.ts`.

## Gotchas

- Each pet has its own model (`pet-card-model`). The `petsFlat` test seam draws them without the 3D
  layer.

- A pet always breathes, so Playwright never sees it as stable: click with
  `page.mouse.click` at the centre of its `boundingBox()`, never `locator.click()`.
- The first 3D render takes about a second on a real GPU and longer in software; wait up to 60 s.
- A pending pet is hidden until its render lands, so `pet` can exist with nothing on screen yet.
- A failed render gets a new WebGL renderer, and a crashed render worker is replaced; after three
  crashes 3D is given up until a restart and pets are drawn flat (`render3d/usePetImages.ts`).
