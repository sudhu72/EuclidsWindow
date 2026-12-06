// The maths writer's lines, kept apart from the writer component so a page
// can hold a draft without loading the editor (MathLive is large).
export interface WriterLine {
  id: string;
  latex: string;
}

export const newLineId = () => Math.random().toString(36).slice(2, 9);
export const blankLines = (): WriterLine[] => [{ id: newLineId(), latex: "" }];
