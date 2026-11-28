import { EmptyState } from "../../index";
import type { LiffPageContext } from "../session";
import { createSalonApi, type MenuItem } from "./api";
import { formatYen } from "./datetime";
import { ErrorBlock, LoadingBlock, StepHeader, useLoad } from "./parts";

export interface MenuStepProps {
  ctx: LiffPageContext;
  onSelect: (menu: MenuItem) => void;
}

const UNCATEGORIZED = "その他";

function groupByCategory(menus: MenuItem[]): Array<[string, MenuItem[]]> {
  const grouped = new Map<string, MenuItem[]>();
  for (const menu of menus) {
    const key = menu.category_label ?? UNCATEGORIZED;
    grouped.set(key, [...(grouped.get(key) ?? []), menu]);
  }
  return [...grouped.entries()];
}

export default function MenuStep({ ctx, onSelect }: MenuStepProps) {
  const [state, reload] = useLoad(() => createSalonApi(ctx).menus(), [ctx]);
  return (
    <>
      <StepHeader title="メニューの選択" step={1} />
      {state.kind === "loading" && <LoadingBlock label="メニューを読み込み中" />}
      {state.kind === "error" && (
        <ErrorBlock title="メニューを読み込めませんでした" onRetry={reload} />
      )}
      {state.kind === "ready" && state.data.menus.length === 0 && (
        <div className="lc-liff-section">
          <EmptyState
            title="まだメニューが登録されていません"
            description="お店の準備が整うまで、しばらくお待ちください。"
          />
        </div>
      )}
      {state.kind === "ready" &&
        groupByCategory(state.data.menus).map(([category, items]) => (
          <section
            key={category}
            className="lc-salon-category"
            aria-labelledby={`menu-cat-${category}`}
          >
            <h2 id={`menu-cat-${category}`} className="lc-salon-category__title">
              {category}
            </h2>
            <ul className="lc-salon-list">
              {items.map((menu) => (
                <li key={menu.id}>
                  <button type="button" className="lc-salon-choice" onClick={() => onSelect(menu)}>
                    <span className="lc-salon-choice__body">
                      <span className="lc-salon-choice__name">{menu.name}</span>
                      {menu.description && (
                        <span className="lc-salon-choice__text">{menu.description}</span>
                      )}
                      <span className="lc-salon-choice__text">
                        所要 {menu.duration_minutes}分
                        {menu.buffer_after_minutes > 0 &&
                          `（あとに ${menu.buffer_after_minutes}分の余白）`}
                      </span>
                    </span>
                    <span className="lc-salon-choice__price">{formatYen(menu.base_price)}〜</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
    </>
  );
}
