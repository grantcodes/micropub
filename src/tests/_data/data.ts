import endpoints from "./endpoints.js";
import micropubConfig from "./micropub-config.js";
import note from "./note.js";
import article from "./article.js";
import { metadataPageHtml, pageHtml } from "./page-html.js";

const metadata = {
	issuer: "https://indieauth.example/",
	authorization_endpoint: "https://indieauth.example/auth",
	token_endpoint: "https://indieauth.example/token",
	code_challenge_methods_supported: ["S256"],
};

export const data = {
	endpoints,
	micropubConfig,
	mf2: {
		note,
		article,
		list: [note, article],
	},
	token: "token",
	fileUrl: "http://localhost:3313/media/image.jpg",
	pageHtml,
	metadataPageHtml,
	metadata,
};
