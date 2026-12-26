/** Picks the drawing for a lesson's renderer. Lessons sharing a renderer need no new UI code. */
import type { ComponentType } from "react";
import type { LessonAction, LessonView } from "../api/contract";
import { DpTable } from "./DpTable";
import { ObjectGraph } from "./ObjectGraph";
import { Panels } from "./Panels";
import { TransformGrid } from "./TransformGrid";

export interface LabProps { view: LessonView; act: (a: LessonAction) => void; busy: boolean; example?: boolean }

const RENDERERS: Record<LessonView["renderer"], ComponentType<LabProps>> = {
  "dp-table": DpTable, "object-graph": ObjectGraph, "transform-grid": TransformGrid, panels: Panels,
};

export function Lab(props: LabProps) {
  const View = RENDERERS[props.view.renderer];
  const hidden = props.view.current.visual.hidden === true;
  return (
    <div className="lab">
      {props.example ? <p className="muted" data-testid="example-note">This is the worked example, with its own numbers. It is not your problem.</p> : null}
      {hidden ? <p className="muted">Practice mode: the result appears after you predict it.</p> : null}
      <View {...props} />
    </div>
  );
}
