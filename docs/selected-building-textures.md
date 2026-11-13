# Original textures, selected-building detail

Selecting a building restores the original Valdrada façade shader from
`client/src/world/materials.js`. Its windows, brickwork, stone, plaster, glass
and roof treatment use the compiled building's style, colors, floor spacing,
window spacing and exact footprint. Courtyard holes remain open. The rest of
the map retains lightweight geometry and the compiled color palette.

This is a modeled appearance, not a photograph or a claim that the façade
matches present conditions. It does not load a separate real-building photo
provider. It also does not reproduce the full simulator's landmark massing,
street furniture, shadows, crowds, signage atlas or postprocessing.

## Controls

The selected-building panel has an **Original building textures** checkbox,
a **Closer view** button and a retry button if a surface download fails.
Close-up frames the selected model and collapses the phone sheet to reveal it.
Turning detail off or clearing selection releases the detailed geometry and
its textures. A missing surface image leaves procedural façade detail usable.

## Phone budgets

- One detailed mesh at a time, capped at 12,000 vertices. More complex footprints
  stay lightweight instead of being truncated or assigned a different shape.
- Only the selected masonry family's original release JPG is requested:
  `wall_redbrick`, `wall_brownbrick`, `wall_whitebrick`, `wall_stone`, or
  `wall_plaster`. Glass and siding styles do not download a masonry texture.
- Downloads are capped at 750,000 bytes and resized before GPU upload to
  512×512 on Low or 1024×1024 on Balanced. The rest of the façade samplers are
  tiny constant textures (with up to two shared renderer fallback textures), avoiding the simulator's texture bank and font atlas.
- Requests time out after 15 seconds. Selecting another building cancels the
  old request; generation checks prevent late images from replacing the new
  selection. Replaced textures and image bitmaps are disposed.
- Data Saver and 2G connections get procedural detail first. The user can
  explicitly load the surface texture. Browser HTTP caching can reuse source
  files, but GPU memory retains only the active building's resources.
- Existing nine-tile, render-pixel, 30 fps, idle and hidden-tab budgets remain.
  The records-only route imports neither this façade code nor its textures.

The dev/preview server uses Sen's verified on-demand asset middleware. A static
deployment must provision the selected release textures as well as tiles; see
issue #9. Surface files remain downloaded/ignored assets, not new Git binaries.
Their existing upstream credits and release licenses remain applicable.

## Validation

```sh
node --test client/tools/tests/detail-geometry.mjs
EXPLORER_URL=http://127.0.0.1:5222/ node tools/explorer-textures-browser.mjs
```

The browser harness checks actual local release textures and shaders, mobile
GPU budgets, stale selection, disposal, texture failures/retry, Data Saver and
records-only isolation. NYC record lookups are mocked. Phone emulation is not
a measurement of battery life or sustained frame rate on physical hardware;
that remains tracked in issue #4. Implementation is tracked in issue #14.
