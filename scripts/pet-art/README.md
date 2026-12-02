# Registered FishBone desktop artwork

The host displays a 420 × 720 transparent canvas at approximately 114 × 195 DIP. `art/production` contains seven body poses, an iris plate and three eyelid plates. Each PNG has the same registration. Composite body → iris → eyelids. The selected eyelid masks iris movement at the edge of each eye socket.

| Gesture | Body plate | Eye/lid Y offset in source pixels |
| --- | --- | --- |
| Standing | `idle.png` | 0 |
| Greeting | `wave-1.png`, `wave-2.png` | 0 |
| Catching a thought | `reach.png` | 0 |
| Acknowledging a requirement | `nod.png` | +2 |
| Stepping | `step-l.png`, `step-r.png` | 0 |

Eye apertures sit at source pixels (147–183, 206–232) and (226–261, 203–231). Keep iris travel within ±4 horizontal and ±2 vertical source pixels. `lid-open.png` provides aperture occlusion. `lid-half.png` and `lid-closed.png` supply the mid-blink and closed lashes. The reach frame places its outermost fingertip at (44, 381). Position the spark just above the fingertip at (45, 369), approximately (10.7%, 51.3%) within the painting area.

## Regenerating

Run these commands from the workspace root with a writable staging directory. The rendering stage takes a 3D master with `EyeSurface.L` and `EyeSurface.R` materials, FishBone's named limb bones and the front-facing registration of the reference model. Composition uses Python 3 with Pillow, OpenCV, SciPy and NumPy.

```sh
/Applications/Blender.app/Contents/MacOS/Blender -b -t 6 --python-exit-code 1 \
  --python desktop-client/scripts/pet-art/render.py -- \
  design/desktop-pet-3d/FishBone-pet-fingers-refined.glb /tmp/fishbone-pet-bake
python3 desktop-client/scripts/pet-art/compose.py \
  /tmp/fishbone-pet-bake desktop-client/src/renderer/pet/art/production
```

`proof.png` in staging shows the composite at 195 DIP over a neutral background. Hand, forearm, step and tail motion come from the skinned model. For greeting, the right elbow bends and forearm rotation presents the palm. For catching a thought, the palm turns upward and outward. The forearm takes 80% of the axial palm turn about the elbow-to-wrist line, and the hand takes the remaining 20%. Each body plate uses the pose’s full RGBA Cycles render. The eye mask comes directly from material IDs. Half and closed lids follow the projected aperture and sample the surrounding facial color. Composition clears RGB in fully transparent pixels before lossless PNG encoding.

Master SHA-256 `88d06ae15c9dcfedf8d94c718e18bde9da9504b2390311c96722c069cb08d004`.
