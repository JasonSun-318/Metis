import { useTranslation } from "react-i18next";
import "../styles/update-download-progress.css";

export function UpdateDownloadProgress({ progress }: { readonly progress: number }) {
	const { t } = useTranslation();
	return (
		<span className="update-download-progress">
			<progress aria-label={t("Update download progress")} max={100} value={progress} />
			<span>{progress}%</span>
		</span>
	);
}
