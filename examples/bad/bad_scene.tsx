// Synthetic intentionally flawed fixture for testing scripts/audit-3d-project.mjs.
// NEVER copy patterns from this file into production code.
import React, { useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { ContactShadows } from '@react-three/drei';
import { EffectComposer, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';

function BadChair() {
  const [ticks, setTicks] = useState(0);
  useFrame((state) => {
    const tmp = new THREE.Vector3(1, 2, 3);
    state.camera.position.lerp(tmp, 0.01);
    setTicks((t) => t + 1);
  });

  const tex = new THREE.Texture();
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshPhongMaterial({ normalMap: tex });
  const geo = new THREE.BoxGeometry(1, 1, 1);

  return <mesh geometry={geo} material={mat} userData={{ ticks }} />;
}

export function BadScene() {
  return (
    <Canvas gl={{ toneMapping: THREE.ACESFilmicToneMapping }}>
      <BadChair />
      <ContactShadows position={[0, 0, 0]} />
      <EffectComposer>
        <ToneMapping mode={ToneMappingMode.AGX} />
      </EffectComposer>
    </Canvas>
  );
}
