# Sanspareil 3D

Interactive 3D Gaussian splat viewer for a reconstruction made from a walk-through video.

- Viewer: [Spark](https://sparkjs.dev/) 2.4.0 on [three.js](https://threejs.org/) 0.180.0, loaded from jsDelivr; no build step.
- Models are listed in `models.json` (`url` = splat file, `cameras` = filmed camera path, `start` = first frame name for the start view).
- Splats are stored as [SOG](https://developer.playcanvas.com/user-manual/gaussian-splatting/formats/sog/), converted with
  [`@playcanvas/splat-transform`](https://www.npmjs.com/package/@playcanvas/splat-transform):
  `splat-transform point_cloud.ply -N --sog-version 2 splats/<name>.sog`
  (use `--sog-version 2`: Spark 2.4.0 renders the default SOG v3 output visibly degraded)

Run locally: `python3 -m http.server` in this folder, then open http://localhost:8000.
Hosting: GitHub Pages (Settings → Pages → deploy from branch `main`, folder `/`).
