import { useTranslation } from "react-i18next";
import { CaretLeft, CaretRight } from "../icons.tsx";
import { iconSize } from "../ui/icon-size.ts";
import { MenuSelect } from "./MenuSelect.tsx";

export const PLUGIN_PAGE_SIZE = 20;

export function PluginListPager({
	onPage,
	page,
	pages,
	total,
}: {
	readonly onPage: (page: number) => void;
	readonly page: number;
	readonly pages: number;
	readonly total: number;
}) {
	const { t } = useTranslation();
	return (
		<nav aria-label={t("Pagination")} className="plugins-pagination">
			<span className="plugins-pagination-summary">
				{t("Showing {{start}}–{{end}} of {{total}}", {
					start: (page - 1) * PLUGIN_PAGE_SIZE + 1,
					end: Math.min(page * PLUGIN_PAGE_SIZE, total),
					total,
				})}
			</span>
			<div className="plugins-pagination-pager">
				<button aria-label={t("Previous page")} disabled={page <= 1} onClick={() => onPage(page - 1)} type="button">
					<CaretLeft aria-hidden="true" size={iconSize.lg} />
				</button>
				<MenuSelect
					ariaLabel={t("Go to page")}
					menuAlign="end"
					value={String(page)}
					onChange={(value) => onPage(Number(value))}
					options={Array.from({ length: pages }, (_, i) => ({
						value: String(i + 1),
						label: t("Page {{page}} of {{pages}}", { page: i + 1, pages }),
					}))}
				/>
				<button aria-label={t("Next page")} disabled={page >= pages} onClick={() => onPage(page + 1)} type="button">
					<CaretRight aria-hidden="true" size={iconSize.lg} />
				</button>
			</div>
		</nav>
	);
}
