// テンプレートの領域の並びを小さな図で示す（読み上げには出さない。名前と説明が文で付く）。
import { IMAGE_DIMENSIONS } from './geometry';
import type { RichMenuTemplate } from './templates';

export function TemplatePreview({ template }: { template: RichMenuTemplate }) {
  const dims = IMAGE_DIMENSIONS[template.size];
  return (
    <svg className="lc-rm-template-preview" viewBox={`0 0 ${dims.width} ${dims.height}`} aria-hidden="true" focusable="false" width={96} height={Math.round((96 * dims.height) / dims.width)}>
      <rect className="lc-rm-template-preview__frame" x={0} y={0} width={dims.width} height={dims.height} />
      {template.areas.map((a, i) => (
        <rect key={i} className="lc-rm-template-preview__area" x={a.x + 20} y={a.y + 20} width={a.width - 40} height={a.height - 40} />
      ))}
    </svg>
  );
}
