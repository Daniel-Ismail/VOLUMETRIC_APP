// The sensors over the belt: a body with its name for each and, with the coverage shown, the
// pyramid it sees down to its footprint.

import { memo, useEffect, useMemo } from "react";
import * as THREE from "three";
import { TOKENS } from "../../lib/theme";
import type { ResolvedTheme } from "../../state/store";
import { sensorColor } from "../sensors";
import { DASH_MM, GAP_MM } from "./Floor";
import { Label } from "./Label";

/** Half a body's side: a share of half the footprint, but at least so much (mm). */
const BODY_SHARE = 0.08;
const BODY_LEAST_MM = 25;
/** A body's height as a share of its side. */
const BODY_HEIGHT = 0.3;
const LABEL_PX = 13;
/** How far a label's lower edge lies over the top of its body, as a share of the label's height. */
const LABEL_LIFT = 0.25;

/** How strong the faces of a pyramid and its edges are. */
const FACE_OPACITY: Record<ResolvedTheme, number> = { light: 0.035, dark: 0.06 };
const EDGE_OPACITY = 0.45;

interface Props {
  /** Each sensor's place across the belt (mm). */
  sx: number[];
  /** Half the side of a footprint, and the height of the sensors over the belt (mm). */
  half: number;
  h: number;
  coverage: boolean;
  theme: ResolvedTheme;
}

/** The body and its edges, around the sensor's place. */
function bodyShape(half: number) {
  const side = 2 * Math.max(BODY_LEAST_MM, BODY_SHARE * half);
  const body = new THREE.BoxGeometry(side, side, BODY_HEIGHT * side);
  return { body, bodyEdges: new THREE.EdgesGeometry(body), top: (BODY_HEIGHT * side) / 2 };
}

/** The pyramid from (0, 0, `h`) to the footprint's corners: its four faces, and its four edges for dashes. */
function pyramidShape(half: number, h: number) {
  const corners = [[-half, -half, 0], [half, -half, 0], [half, half, 0], [-half, half, 0]];
  const faces = new THREE.BufferGeometry();
  faces.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, h, ...corners.flat()], 3));
  faces.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1]);
  const edges = new THREE.BufferGeometry();
  edges.setAttribute("position", new THREE.Float32BufferAttribute(corners.flatMap((c) => [0, 0, h, ...c]), 3));
  new THREE.LineSegments(edges).computeLineDistances();
  return { faces, edges };
}

/** Drawn again only when one of its props changes, not with every snapshot. */
export const Sensors = memo(function Sensors({ sx, half, h, coverage, theme }: Props) {
  const { chrome, line } = TOKENS[theme];
  // The sensors are alike: they share their shapes.
  const { body, bodyEdges, top } = useMemo(() => bodyShape(half), [half]);
  const { faces, edges } = useMemo(() => pyramidShape(half, h), [half, h]);
  useEffect(
    () => () => {
      body.dispose();
      bodyEdges.dispose();
    },
    [body, bodyEdges],
  );
  useEffect(
    () => () => {
      faces.dispose();
      edges.dispose();
    },
    [faces, edges],
  );

  return sx.map((x, s) => {
    const colour = sensorColor(s, theme);
    return (
      <group key={s} position={[x, 0, 0]}>
        <mesh name={`sensor-body-${s + 1}`} geometry={body} position={[0, 0, h]}>
          <meshStandardMaterial color={colour} />
          <lineSegments geometry={bodyEdges}>
            <lineBasicMaterial color={line} />
          </lineSegments>
        </mesh>
        <Label
          name={`sensor-label-${s + 1}`}
          text={`S${s + 1}`}
          at={[0, 0, h + top]}
          px={LABEL_PX}
          bold
          colour={colour}
          halo={chrome}
          anchor={[0.5, -LABEL_LIFT]}
        />
        {coverage && (
          <group name={`coverage-${s + 1}`}>
            <mesh geometry={faces}>
              <meshBasicMaterial
                color={colour}
                transparent
                opacity={FACE_OPACITY[theme]}
                side={THREE.DoubleSide}
                depthWrite={false}
              />
            </mesh>
            <lineSegments geometry={edges}>
              <lineDashedMaterial color={colour} transparent opacity={EDGE_OPACITY} dashSize={DASH_MM} gapSize={GAP_MM} />
            </lineSegments>
          </group>
        )}
      </group>
    );
  });
});
