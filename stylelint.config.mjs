// The plugin directory's review lints styles.css against the browser of an older Obsidian (Chrome 128) and warns on
// any feature that browser supports only in part. The same check here fails `npm run check` first.
export default {
	plugins: ["stylelint-no-unsupported-browser-features"],
	rules: {
		"plugin/no-unsupported-browser-features": [true, { browsers: ["chrome 128"] }],
	},
};
