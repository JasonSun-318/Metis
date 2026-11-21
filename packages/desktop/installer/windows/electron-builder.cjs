const { join } = require("node:path");

module.exports = {
	appId: "com.squirrel.Metis.Metis",
	productName: "Metis",
	artifactName: "Metis-${version} Setup.${ext}",
	publish: null,
	npmRebuild: false,
	win: {
		icon: "assets/metis.ico",
	},
	nsis: {
		oneClick: false,
		allowToChangeInstallationDirectory: true,
		allowElevation: false,
		packElevateHelper: false,
		differentialPackage: false,
		// The update stages the archive with NSISunz, which reports extraction failures.
		useZip: true,
		preCompressedFileExtensions: [],
		installerLanguages: ["en_US", "zh_CN"],
		installerIcon: "assets/metis.ico",
		uninstallerIcon: "assets/metis.ico",
		include: join(__dirname, "installer.nsh"),
	},
};
