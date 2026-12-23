// Polished metal mirrors the whole room at grazing angles, which draws a pale (or dark) cut-out line round every silhouette.
// This settles the last few degrees into the metal's own colour, so edges stay clean on bone and on night.
export function softRim(m, k = 0.6, edge = 0.34) {
  m.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace('#include <opaque_fragment>', `
      vec3 rimDir = isOrthographic ? vec3(0.0, 0.0, 1.0) : normalize(vViewPosition);
      outgoingLight = mix(diffuseColor.rgb * ${k.toFixed(3)}, outgoingLight, smoothstep(0.0, ${edge.toFixed(3)}, saturate(dot(rimDir, normalize(normal)))));
      #ifdef USE_COLOR
      outgoingLight *= vColor.r; // baked shade darkens the gloss too, not only the metal under it
      #endif
      #include <opaque_fragment>`);
  };
  m.customProgramCacheKey = () => `rim${k}/${edge}`;
  return m;
}
