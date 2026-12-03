# Registered FishBone desktop artwork

The host displays a 420 × 720 transparent canvas at approximately 114 × 195 DIP. `art/production` contains nine body poses, an iris plate and three eyelid plates. Each PNG has the same registration. Composite body → iris → eyelids. The selected eyelid masks iris movement at the edge of each eye socket.

| Gesture | Body plate | Eye/lid Y offset in source pixels |
| --- | --- | --- |
| Standing | `idle.png` | 0 |
| Greeting | `wave-1.png`, `wave-2.png` | 0 |
| Recovering from dizziness | `dizzy-enter.png`, `dizzy-hold.png` | 0 |
| Catching a thought | `reach.png` | 0 |
| Acknowledging a requirement | `nod.png` | +2 |
| Stepping | `step-l.png`, `step-r.png` | 0 |

Eye apertures sit at source pixels (147–183, 206–232) and (226–261, 203–231). Keep iris travel within ±4 horizontal and ±2 vertical source pixels. `lid-open.png` provides aperture occlusion. `lid-half.png` and `lid-closed.png` supply the mid-blink and closed lashes. The reach frame places its outermost fingertip at (44, 381). Position the spark just above the fingertip at (45, 369), approximately (10.7%, 51.3%) within the painting area.

## Approved GreetingWave atlas

The full tap greeting uses `greeting-0.webp`, `greeting-1.webp` and `greeting.json` from `art/production`. The camera, lighting, blank eye surfaces and logical 420 × 720 registration are shared with the original plates. The 2.6-second GLB action yields 52 frames at 20 fps. Each sheet packs 26 frames in row-major order across 8 columns and 4 rows, with 210 × 360 RGBA cells (1680 × 1440 per sheet). The last six cells are transparent. The first and last cells use the registered standing pose; three boundary samples transition to/from the newer hand/arm geometry.

For each frame the six `eyeMatrices` coefficients are a Canvas 2D transform `[a,b,c,d,e,f]` in logical source pixels. They fit the projected posed eye-surface vertices to the neutral eye apertures; the iris and lid sprites compose in their original space before applying this transform. The maximum residual across the approved clip was 0.011 source pixels. Both WebP sheets use lossless alpha with high-quality RGB and together occupy 995,336 bytes.

Regenerate from the `desktop-client` directory:

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b -t 6 --python-exit-code 1 \
  --python scripts/pet-art/render_greeting.py -- \
  ../design/desktop-pet-3d/FishBone-pet-chibi-wide-wave.glb /tmp/fishbone-greeting
python3 scripts/pet-art/pack_greeting.py /tmp/fishbone-greeting src/renderer/pet/art/production
```

## Regenerating the standing and single-pose plates

Run these commands from the workspace root with a writable staging directory. The rendering stage takes a 3D master with `EyeSurface.L` and `EyeSurface.R` materials, FishBone's named limb bones and the front-facing registration of the reference model. Composition uses Python 3 with Pillow, OpenCV, SciPy and NumPy.

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b -t 6 --python-exit-code 1 \
  --python desktop-client/scripts/pet-art/render.py -- \
  design/desktop-pet-3d/FishBone-tail-wag.glb /tmp/fishbone-pet-bake
python3 desktop-client/scripts/pet-art/compose.py \
  /tmp/fishbone-pet-bake desktop-client/src/renderer/pet/art/production
```

`proof.png` in staging shows the composite at 195 DIP over a neutral background. Hand, forearm, step and tail motion come from the skinned model. For greeting, the right elbow bends, the forearm rolls and the index and little fingers spread. Both wave poses face the camera (palm normal dot view direction 0.998; projected index-to-little-finger knuckle span 5.01 DIP). Dizziness raises the right hand to the temple, with the head and eye registration fixed in both frames. For catching a thought, the palm turns upward and outward. The greeting and dizziness poses use local shoulder, elbow and wrist rotation, with an elbow target and forearm roll in `gesture_poses.py`. The reach frame retains its 80% forearm axial turn. Each body plate uses the pose’s full RGBA Cycles render. The eye mask comes directly from material IDs. Half and closed lids follow the projected aperture and sample the surrounding facial color. Composition clears RGB in fully transparent pixels before lossless PNG encoding.

Master SHA-256 `cf6cf57375a5e1e692770cd2a74b2274e010da68889407c005515732ef9bc06f`.
