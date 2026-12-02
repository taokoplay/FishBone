"""Registered offline gestures. Wrist targets are in Blender metres, in master space."""
import math
from mathutils import Matrix, Vector


def apply_gesture(arm, name, refresh):
    bones = arm.pose.bones
    def location(bone):
        return arm.matrix_world @ bones[bone].head
    def rotate(bone, rotation):
        # Express the solved world rotation in the joint's own local pose space.
        p = bones[bone]
        before = arm.matrix_world @ p.matrix
        local_rotation = before.to_quaternion().inverted() @ rotation @ before.to_quaternion()
        p.matrix = p.matrix @ local_rotation.to_matrix().to_4x4()
        refresh()
    def axes():
        distal = (location('Middle.02.R') - location('Hand.R')).normalized()
        radial = location('Index.01.R') - location('Pinky.01.R')
        normal = radial.cross(distal).normalized()
        return distal, normal
    def project(v, axis):
        return (v-axis*axis.dot(v)).normalized()
    def frame(distal, normal):
        across = distal.cross(normal).normalized()
        return Matrix((across, distal, across.cross(distal))).transposed().to_quaternion()

    # Wrist, outward elbow pole, finger direction, palm-facing direction.
    targets = {
        'wave-1': ((-.210,-.069,.726),(-.18,-.035,.55),(-.32,-.04,.94),(0,-1,.12)),
        'wave-2': ((-.187,-.079,.750),(-.22,-.032,.565),(.13,-.06,.99),(0,-1,.10)),
        'dizzy-enter': ((-.162,-.105,.761),(-.19,-.047,.568),(.36,.13,.92),(.92,.39,-.08)),
        'dizzy-hold': ((-.152,-.116,.785),(-.18,-.055,.58),(.29,.20,.936),(.85,.50,-.14)),
    }
    target,pole,forward,palm = map(Vector, targets[name]); forward.normalize();palm=project(palm,forward)
    shoulder=location('UpperArm.R');elbow=location('Forearm.R');wrist=location('Hand.R')
    a=(elbow-shoulder).length; b=(wrist-elbow).length; chord=target-shoulder; direction=chord.normalized()
    distance=min(chord.length,a+b-.0001);target=shoulder+direction*distance
    run=(a*a-b*b+distance*distance)/(2*distance)
    bend=project(pole-shoulder,direction)
    joint=shoulder+direction*run+bend*math.sqrt(max(0,a*a-run*run))
    rotate('UpperArm.R',(elbow-shoulder).rotation_difference(joint-shoulder))
    elbow=location('Forearm.R'); wrist=location('Hand.R');rotate('Forearm.R',(wrist-elbow).rotation_difference(target-elbow))
    distal,normal=axes(); arm_axis=(location('Hand.R')-elbow).normalized()
    target_normal=forward.rotation_difference(distal) @ palm
    p=project(normal,arm_axis); q=project(target_normal,arm_axis)
    from mathutils import Quaternion
    roll=math.atan2(arm_axis.dot(p.cross(q)),p.dot(q));rotate('Forearm.R',Quaternion(arm_axis,roll*.88))
    distal,normal=axes(); rotate('Hand.R', frame(forward,palm) @ frame(distal,normal).inverted())
    if name.startswith('wave'):
        # Spread the four fingers about the *palm* normal, preserving their flexion.
        for digit,angle in [('Index',-8),('Middle',-2),('Ring',4),('Pinky',10)]:
            rotate(digit+'.01.R',Quaternion(palm, math.radians(angle)))
    distal,normal=axes()
    finger_width=(location('Index.01.R')-location('Pinky.01.R')).xz.length
    print('Gesture pose check',name,'camera-facing palm normal',round(-normal.y,3),
          'projected index–pinky MCP span DIP',round(finger_width*195/1.26,2),
          'wrist residual (degrees)',round(math.degrees(bones['Hand.R'].matrix_basis.to_quaternion().angle),1),flush=True)
