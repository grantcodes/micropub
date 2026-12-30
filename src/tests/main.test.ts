import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, it, mock } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { data as serverData } from "./_data/data.js";
import testImageName from "./_data/image.png";
import { MicropubError } from "../lib/micropub-error.js";
import { Micropub } from "../main.js";

/* eslint-disable @typescript-eslint/no-floating-promises */

// eslint-disable-next-line @typescript-eslint/naming-convention
const __dirname = dirname(fileURLToPath(import.meta.url));

const baseOptions = {
	clientId: "https://test.com",
	redirectUri: "https://test.com/redirect",
	me: "https://example.com",
	state: "state",
};

const fullOptions = {
	...baseOptions,
	token: "token",
	tokenEndpoint: serverData.endpoints.token_endpoint,
	authEndpoint: serverData.endpoints.authorization_endpoint,
	micropubEndpoint: serverData.endpoints.micropub,
	mediaEndpoint: serverData.endpoints.media,
};

// let testServerInstance: null | Server = null

describe("Micropub", () => {
	afterEach(() => {
		mock.reset();
	});

	/**
	 * Tests that a method will throw an error if the required options are not set
	 */
	it("Basic required fields", async () => {
		const micropub = new Micropub();

		try {
			await micropub.getAuthUrl();
			throw new Error("Test failed, did not throw expected error");
		} catch (err: unknown) {
			assert.ok(err instanceof MicropubError);
			assert.equal(err.message, "Missing required options: me, state");
		}
	});

	it("Check required options function", () => {
		const micropub = new Micropub();

		try {
			micropub.options = { foo: "bar" };
		} catch (err: unknown) {
			assert.ok(err instanceof MicropubError);
			assert.equal(err.error, null);
			assert.equal(err.message, "Unknown option: foo");
			assert.equal(err.status, null);
		}

		micropub.options = { state: "bar" };

		try {
			micropub.checkRequiredOptions(["me"]);
		} catch (err: unknown) {
			assert.ok(err instanceof MicropubError);
			assert.equal(err.error, null);
			assert.equal(err.message, "Missing required options: me");
			assert.equal(err.status, null);
		}

		assert.ok(micropub.checkRequiredOptions(["state"]));

		try {
			micropub.options = { me: "bar" };
		} catch (err: unknown) {
			assert.ok(err instanceof MicropubError);
			assert.equal(err.error, null);
			assert.equal(
				err.message,
				"Attempted to set me option with an invalid URL",
			);
			assert.equal(err.status, null);
		}
	});

	it("Get endpoints from url html", async () => {
		mock.method(global, "fetch", () => ({
			status: 200,
			text: () => serverData.pageHtml,
			headers: new Headers({ "Content-Type": "text/html" }),
		}));

		const micropub = new Micropub(baseOptions);
		const endpoints = await micropub.getEndpointsFromUrl(baseOptions.me);
		assert.equal(endpoints.auth, fullOptions.authEndpoint);
		assert.equal(endpoints.token, fullOptions.tokenEndpoint);
		assert.equal(endpoints.micropub, fullOptions.micropubEndpoint);
	});

	it("Get endpoints from url headers", async () => {
		mock.method(global, "fetch", () => ({
			status: 200,
			text: () => "",
			headers: new Headers({
				Link: `<${fullOptions.authEndpoint}>; rel="authorization_endpoint", <${fullOptions.tokenEndpoint}>; rel="token_endpoint", <${fullOptions.micropubEndpoint}>; rel="micropub"`,
			}),
		}));

		const micropub = new Micropub(baseOptions);
		const endpoints = await micropub.getEndpointsFromUrl(baseOptions.me);
		assert.equal(endpoints.auth, fullOptions.authEndpoint);
		assert.equal(endpoints.token, fullOptions.tokenEndpoint);
		assert.equal(endpoints.micropub, fullOptions.micropubEndpoint);
	});

	it("discovers IndieAuth endpoints from metadata", async () => {
		const fetchMock = mock.method(global, "fetch", (url) => {
			if (url === baseOptions.me) {
				return {
					ok: true,
					url: baseOptions.me,
					text: () => serverData.metadataPageHtml,
					headers: new Headers({ "content-type": "text/html" }),
				};
			}

			return {
				ok: true,
				json: () => ({ ...serverData.metadata, issuer: "https://example.com/" }),
				headers: new Headers({ "content-type": "application/json" }),
			};
		});

		const micropub = new Micropub(baseOptions);
		const endpoints = await micropub.getEndpointsFromUrl(baseOptions.me);
		assert.equal(endpoints.auth, serverData.metadata.authorization_endpoint);
		assert.equal(endpoints.token, serverData.metadata.token_endpoint);
		assert.equal(micropub.options.issuer, "https://example.com/");
		assert.equal(micropub.options.metadataUrl, "https://example.com/metadata");
		assert.equal(
			fetchMock.mock.calls[1].arguments[0],
			"https://example.com/metadata",
		);
	});

	it("prefers HTTP Link metadata over HTML metadata", async () => {
		const fetchMock = mock.method(global, "fetch", (url) => {
			if (url === baseOptions.me) {
				return {
					ok: true,
					url: baseOptions.me,
					text: () => serverData.metadataPageHtml,
					headers: new Headers({
						"content-type": "text/html",
						link: '<https://header.example/metadata>; rel="indieauth-metadata"',
					}),
				};
			}

			return {
				ok: true,
				json: () => ({
					...serverData.metadata,
					issuer: "https://header.example/",
					authorization_endpoint: "https://header.example/auth",
					token_endpoint: "https://header.example/token",
				}),
				headers: new Headers({ "content-type": "application/json" }),
			};
		});

		const endpoints = await new Micropub(baseOptions).getEndpointsFromUrl(
			baseOptions.me,
		);
		assert.equal(endpoints.auth, "https://header.example/auth");
		assert.equal(
			fetchMock.mock.calls[1].arguments[0],
			"https://header.example/metadata",
		);
	});

	it("does not discover HTML metadata from a non-HTML profile", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			ok: true,
			url: baseOptions.me,
			text: () => `{"response": "is not HTML"}`,
			headers: new Headers({ "content-type": "application/json" }),
		}));

		await assert.rejects(
			new Micropub(baseOptions).getEndpointsFromUrl(baseOptions.me),
			MicropubError,
		);
		assert.equal(fetchMock.mock.calls.length, 1);
	});

	it("resolves metadata relative to the final profile URL", async () => {
		const fetchMock = mock.method(global, "fetch", (url) => {
			if (url === baseOptions.me) {
				return {
					ok: true,
					url: "https://example.com/profile",
					text: () => serverData.metadataPageHtml,
					headers: new Headers({ "content-type": "text/html" }),
				};
			}

			return {
				ok: true,
				json: () => ({ ...serverData.metadata, issuer: "https://example.com/" }),
				headers: new Headers({ "content-type": "application/json" }),
			};
		});

		await new Micropub(baseOptions).getEndpointsFromUrl(baseOptions.me);
		assert.equal(
			fetchMock.mock.calls[1].arguments[0],
			"https://example.com/metadata",
		);
	});

	it("uses legacy IndieAuth relations only without metadata", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			ok: true,
			url: baseOptions.me,
			text: () => serverData.pageHtml,
			headers: new Headers({ "content-type": "text/html" }),
		}));

		const endpoints = await new Micropub(baseOptions).getEndpointsFromUrl(
			baseOptions.me,
		);
		assert.equal(endpoints.auth, fullOptions.authEndpoint);
		assert.equal(endpoints.token, fullOptions.tokenEndpoint);
		assert.equal(fetchMock.mock.calls.length, 1);
	});

	it("clears metadata callback validation after legacy discovery", async () => {
		let discovery = "metadata";
		const fetchMock = mock.method(global, "fetch", (url) => {
			if (url === baseOptions.me) {
				return {
					ok: true,
					url: baseOptions.me,
					text: () =>
						discovery === "metadata"
							? serverData.metadataPageHtml
							: serverData.pageHtml,
					headers: new Headers({ "content-type": "text/html" }),
				};
			}

			if (url === "https://example.com/metadata") {
				return {
					ok: true,
					json: () => ({ ...serverData.metadata, issuer: "https://example.com/" }),
					headers: new Headers({ "content-type": "application/json" }),
				};
			}

			return {
				ok: true,
				json: () => ({
					access_token: serverData.token,
					me: baseOptions.me,
					scope: "create delete update",
				}),
			};
		});
		const micropub = new Micropub(fullOptions);

		await micropub.getEndpointsFromUrl(baseOptions.me);
		discovery = "legacy";
		await micropub.getEndpointsFromUrl(baseOptions.me);
		const token = await micropub.getToken({ code: "code", state: "state" });

		assert.equal(token, serverData.token);
		assert.equal(micropub.options.issuer, undefined);
		assert.equal(micropub.options.metadataUrl, undefined);
		assert.equal(fetchMock.mock.calls.length, 4);
	});

	it("rejects metadata with a non-JSON content type before parsing", async () => {
		const fetchMock = mock.method(global, "fetch", (url) => {
			if (url === baseOptions.me) {
				return {
					ok: true,
					url: baseOptions.me,
					text: () => serverData.metadataPageHtml,
					headers: new Headers({ "content-type": "text/html" }),
				};
			}

			return {
				ok: true,
				json: () => JSON.parse("not JSON"),
				headers: new Headers({ "content-type": "text/plain" }),
			};
		});

		await assert.rejects(
			new Micropub(baseOptions).getEndpointsFromUrl(baseOptions.me),
			MicropubError,
		);
		assert.equal(fetchMock.mock.calls.length, 2);
	});

	for (const [name, metadataResponse, message] of [
		["a non-OK response", undefined, undefined],
		["invalid JSON", () => { throw new SyntaxError("invalid JSON"); }, undefined],
		[
			"a missing issuer",
			{ ...serverData.metadata, issuer: "" },
			"IndieAuth metadata issuer is required",
		],
		[
			"an invalid endpoint URL",
			{ ...serverData.metadata, authorization_endpoint: "not a URL" },
			"IndieAuth metadata authorization_endpoint must be an absolute URL",
		],
		[
			"an insecure issuer",
			{ ...serverData.metadata, issuer: "http://indieauth.example/" },
			"IndieAuth metadata issuer must use HTTPS",
		],
		[
			"an issuer query",
			{ ...serverData.metadata, issuer: "https://indieauth.example/?query" },
			"IndieAuth metadata issuer must not include a query",
		],
		[
			"an issuer fragment",
			{ ...serverData.metadata, issuer: "https://indieauth.example/#fragment" },
			"IndieAuth metadata issuer must not include a fragment",
		],
		[
			"metadata outside the issuer prefix",
			{ ...serverData.metadata, issuer: "https://other.example/" },
			"IndieAuth metadata issuer must be a prefix of the metadata URL",
		],
	]) {
		it(`rejects metadata with ${name}`, async () => {
			mock.method(global, "fetch", (url) => {
				if (url === baseOptions.me) {
					return {
						ok: true,
						url: baseOptions.me,
						text: () => serverData.metadataPageHtml,
						headers: new Headers({ "content-type": "text/html" }),
					};
				}

				return {
					ok: metadataResponse !== undefined,
					json: typeof metadataResponse === "function"
						? metadataResponse
						: () => metadataResponse,
					headers: new Headers({ "content-type": "application/json" }),
				};
			});

			await assert.rejects(
				new Micropub(baseOptions).getEndpointsFromUrl(baseOptions.me),
				(err: unknown) => {
					assert.ok(err instanceof MicropubError);
					if (message) {
						assert.equal(err.message, message);
						if (typeof metadataResponse === "object" && metadataResponse !== null) {
							for (const value of Object.values(metadataResponse)) {
								if (typeof value === "string" && value) {
									assert.equal(err.message.includes(value), false);
								}
							}
						}
					}
					return true;
				},
			);
		});
	}

	it("accepts metadata without PKCE capability or unknown fields", async () => {
		mock.method(global, "fetch", (url) => {
			if (url === baseOptions.me) {
				return {
					ok: true,
					url: baseOptions.me,
					text: () => serverData.metadataPageHtml,
					headers: new Headers({ "content-type": "text/html" }),
				};
			}

			return {
				ok: true,
				json: () => ({
					issuer: "https://example.com/",
					authorization_endpoint: "https://indieauth.example/auth",
					token_endpoint: "https://indieauth.example/token",
					custom_metadata: true,
				}),
				headers: new Headers({ "content-type": "application/json" }),
			};
		});

		const endpoints = await new Micropub(baseOptions).getEndpointsFromUrl(
			baseOptions.me,
		);
		assert.equal(endpoints.auth, "https://indieauth.example/auth");
	});

	it("Get token", async () => {
		mock.method(global, "fetch", () => ({
			status: 200,
			ok: true,
			json: () => ({
				access_token: serverData.token,
				me: baseOptions.me,
				scope: "create delete update",
			}),
		}));

		const micropub = new Micropub(fullOptions);
		const token = await micropub.getToken("code");
		assert.equal(token, serverData.token);
	});

	it("Get token - returned me has same auth endpoint via discovery", async () => {
		const differentMe = "https://other-user.example.com";
		const pageHtmlWithAuth = `<html><head>
			<link rel="authorization_endpoint" href="${serverData.endpoints.authorization_endpoint}" />
			<link rel="token_endpoint" href="${serverData.endpoints.token_endpoint}" />
			<link rel="micropub" href="${serverData.endpoints.micropub}" />
		</head></html>`;

		mock.method(global, "fetch", (url: string) => {
			if (url === differentMe || url.startsWith(differentMe)) {
				return {
					status: 200,
					ok: true,
					text: () => pageHtmlWithAuth,
					headers: new Headers({ "Content-Type": "text/html" }),
				};
			}

			return {
				status: 200,
				ok: true,
				json: () => ({
					access_token: serverData.token,
					me: differentMe,
					scope: "create delete update",
				}),
			};
		});

		const micropub = new Micropub(fullOptions);
		const token = await micropub.getToken("code");
		assert.equal(token, serverData.token);
	});

	it("Get token - returned me has different auth endpoint throws error", async () => {
		const differentMe = "https://attacker.example.com";
		const pageHtmlWithDifferentAuth = `<html><head>
			<link rel="authorization_endpoint" href="https://attacker.example.com/auth" />
			<link rel="token_endpoint" href="https://attacker.example.com/token" />
			<link rel="micropub" href="https://attacker.example.com/micropub" />
		</head></html>`;

		mock.method(global, "fetch", (url: string) => {
			if (url === differentMe || url.startsWith(differentMe)) {
				return {
					status: 200,
					ok: true,
					text: () => pageHtmlWithDifferentAuth,
					headers: new Headers({ "Content-Type": "text/html" }),
				};
			}

			return {
				status: 200,
				ok: true,
				json: () => ({
					access_token: serverData.token,
					me: differentMe,
					scope: "create delete update",
				}),
			};
		});

		const micropub = new Micropub(fullOptions);
		await assert.rejects(() => micropub.getToken("code"), (err: unknown) => {
			assert.ok(err instanceof MicropubError);
			assert.ok(
				err.message.includes("authorization"),
				`Expected error about authorization, got: ${err.message}`,
			);
			return true;
		});
	});

	it("Get token - exact me match skips re-discovery", async () => {
		let discoveryCallCount = 0;
		mock.method(global, "fetch", (url: string) => {
			if (url === baseOptions.me || url.startsWith(baseOptions.me)) {
				discoveryCallCount++;
			}
			return {
				status: 200,
				ok: true,
				json: () => ({
					access_token: serverData.token,
					me: baseOptions.me,
					scope: "create delete update",
				}),
			};
		});

		const micropub = new Micropub(fullOptions);
		await micropub.getToken("code");
		assert.equal(discoveryCallCount, 0);
	});

	it("exchanges a metadata callback after validating its state and issuer", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			ok: true,
			json: () => ({
				access_token: serverData.token,
				me: baseOptions.me,
				scope: "create delete update",
			}),
		}));
		const micropub = new Micropub({
			...fullOptions,
			issuer: "https://indieauth.example/",
			metadataUrl: "https://indieauth.example/metadata",
			state: "expected-state",
		});

		const token = await micropub.getToken({
			code: "code",
			state: "expected-state",
			iss: "https://indieauth.example/",
		});

		assert.equal(token, serverData.token);
		assert.equal(fetchMock.mock.calls.length, 1);
		const request = fetchMock.mock.calls[0].arguments[1] as RequestInit;
		const body = new URLSearchParams(request.body as string);
		assert.equal(body.get("code"), "code");
		assert.equal(body.has("state"), false);
		assert.equal(body.has("iss"), false);
	});

	// IndieAuth 5.2.1 Authorization Response: validate state and iss before the grant.
	it("rejects a metadata callback without a code before fetching", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({}));
		const micropub = new Micropub({
			...fullOptions,
			issuer: "https://indieauth.example/",
			metadataUrl: "https://indieauth.example/metadata",
			state: "expected-state",
		});

		await assert.rejects(
			micropub.getToken({
				state: "expected-state",
				iss: "https://indieauth.example/",
			} as unknown as { code: string; state: string; iss: string }),
			(err: unknown) =>
				err instanceof MicropubError &&
				err.message === "Authorization response code is required",
		);
		assert.equal(fetchMock.mock.calls.length, 0);
	});

	// IndieAuth 5.2.1 Authorization Response: validate state and iss before the grant.
	it("rejects a metadata callback with an empty code before fetching", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({}));
		const micropub = new Micropub({
			...fullOptions,
			issuer: "https://indieauth.example/",
			metadataUrl: "https://indieauth.example/metadata",
			state: "expected-state",
		});

		await assert.rejects(
			micropub.getToken({
				code: "",
				state: "expected-state",
				iss: "https://indieauth.example/",
			}),
			(err: unknown) =>
				err instanceof MicropubError &&
				err.message === "Authorization response code is required",
		);
		assert.equal(fetchMock.mock.calls.length, 0);
	});

	// IndieAuth 5.2.1 Authorization Response: validate state and iss before the grant.
	it("rejects a metadata callback without its state before fetching", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({}));
		const micropub = new Micropub({
			...fullOptions,
			issuer: "https://indieauth.example/",
			metadataUrl: "https://indieauth.example/metadata",
			state: "expected-state",
		});

		await assert.rejects(
			micropub.getToken({
				code: "code",
				iss: "https://indieauth.example/",
			}),
			(err: unknown) =>
				err instanceof MicropubError &&
				err.message === "Authorization response state is required",
		);
		assert.equal(fetchMock.mock.calls.length, 0);
	});

	// IndieAuth 5.2.1 Authorization Response: validate state and iss before the grant.
	it("rejects a metadata callback with a mismatched state before fetching", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({}));
		const micropub = new Micropub({
			...fullOptions,
			issuer: "https://indieauth.example/",
			metadataUrl: "https://indieauth.example/metadata",
			state: "expected-state",
		});

		await assert.rejects(
			micropub.getToken({
				code: "code",
				state: "unexpected-state",
				iss: "https://indieauth.example/",
			}),
			(err: unknown) =>
				err instanceof MicropubError &&
				err.message ===
					"Authorization response state does not match the authorization request",
		);
		assert.equal(fetchMock.mock.calls.length, 0);
	});

	// IndieAuth 5.2.1 Authorization Response: validate state and iss before the grant.
	it("rejects a metadata callback without its issuer before fetching", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({}));
		const micropub = new Micropub({
			...fullOptions,
			issuer: "https://indieauth.example/",
			metadataUrl: "https://indieauth.example/metadata",
			state: "expected-state",
		});

		await assert.rejects(
			micropub.getToken({ code: "code", state: "expected-state" }),
			(err: unknown) =>
				err instanceof MicropubError &&
				err.message === "Authorization response issuer is required",
		);
		assert.equal(fetchMock.mock.calls.length, 0);
	});

	// IndieAuth 5.2.1 Authorization Response: validate state and iss before the grant.
	it("rejects a metadata callback with a mismatched issuer before fetching", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({}));
		const micropub = new Micropub({
			...fullOptions,
			issuer: "https://indieauth.example/",
			metadataUrl: "https://indieauth.example/metadata",
			state: "expected-state",
		});

		await assert.rejects(
			micropub.getToken({
				code: "code",
				state: "expected-state",
				iss: "https://another-indieauth.example/",
			}),
			(err: unknown) =>
				err instanceof MicropubError &&
				err.message ===
					"Authorization response issuer does not match the discovered metadata issuer",
		);
		assert.equal(fetchMock.mock.calls.length, 0);
	});

	it("exchanges a legacy callback with matching state and no issuer", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			ok: true,
			json: () => ({
				access_token: serverData.token,
				me: baseOptions.me,
				scope: "create delete update",
			}),
		}));
		const micropub = new Micropub(fullOptions);

		const token = await micropub.getToken({ code: "code", state: "state" });

		assert.equal(token, serverData.token);
		assert.equal(fetchMock.mock.calls.length, 1);
	});

	it("Get auth endpoint", async () => {
		mock.method(global, "fetch", () => ({
			status: 200,
			text: () => serverData.pageHtml,
			headers: new Headers({ "Content-Type": "text/html" }),
		}));
		const micropub = new Micropub(baseOptions);
		const authUrlRes = await micropub.getAuthUrl();
		const parsedUrl = new URL(authUrlRes);

		assert.equal(parsedUrl.host, "localhost:3313");
		assert.equal(parsedUrl.pathname, "/auth");
		assert.equal(parsedUrl.searchParams.get("me"), baseOptions.me);
		assert.equal(parsedUrl.searchParams.get("client_id"), baseOptions.clientId);
		assert.equal(
			parsedUrl.searchParams.get("redirect_uri"),
			baseOptions.redirectUri,
		);
		assert.equal(parsedUrl.searchParams.get("state"), baseOptions.state);
		assert.equal(parsedUrl.searchParams.get("response_type"), "code");
		assert.equal(parsedUrl.searchParams.get("scope"), "create delete update");
		assert.ok(parsedUrl.searchParams.get("code_challenge"))
		assert.equal(parsedUrl.searchParams.get("code_challenge_method"), "S256");
	});
	
	it("Get auth endpoint (PKCE off)", async () => {
		mock.method(global, "fetch", () => ({
			status: 200,
			text: () => serverData.pageHtml,
			headers: new Headers({ "Content-Type": "text/html" }),
		}));
		const micropub = new Micropub(baseOptions);
		const authUrlRes = await micropub.getAuthUrl(false);
		const parsedUrl = new URL(authUrlRes);

		assert.equal(parsedUrl.host, "localhost:3313");
		assert.equal(parsedUrl.pathname, "/auth");
		assert.equal(parsedUrl.searchParams.get("me"), baseOptions.me);
		assert.equal(parsedUrl.searchParams.get("client_id"), baseOptions.clientId);
		assert.equal(
			parsedUrl.searchParams.get("redirect_uri"),
			baseOptions.redirectUri,
		);
		assert.equal(parsedUrl.searchParams.get("state"), baseOptions.state);
		assert.equal(parsedUrl.searchParams.get("response_type"), "code");
		assert.equal(parsedUrl.searchParams.get("scope"), "create delete update");
		assert.equal(parsedUrl.searchParams.get("code_challenge"), null)
		assert.equal(parsedUrl.searchParams.get("code_challenge_method"), null);
	});

	it("Verify token", async () => {
		mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({}),
			text: () => "",
			ok: true,
		}));
		const micropub = new Micropub(fullOptions);
		const valid = await micropub.verifyToken();
		assert.ok(valid);
		mock.reset();

		mock.method(global, "fetch", () => ({
			status: 401,
			headers: new Headers({}),
			text: () => "",
			ok: false,
		}));
		micropub.options = { token: "invalid" };
		try {
			await micropub.verifyToken();
			throw new Error("Test failed, did not throw expected error");
		} catch (err: unknown) {
			assert.ok(err instanceof MicropubError);
			assert.equal(err.message, "Token verification failed");
			assert.equal(err.status, 401);
		}
	});

	it("Create note json encoded", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({
				Location: serverData.mf2.note.properties.url[0],
			}),
			text: () => "",
			json: () => serverData.mf2.note,
			ok: true,
		}));

		const micropub = new Micropub(fullOptions);
		const noteUrl = await micropub.create(serverData.mf2.note);
		assert.equal(noteUrl, serverData.mf2.note.properties.url[0]);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(fetchArgs[0], fullOptions.micropubEndpoint);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "POST");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("content-type"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
		assert.equal(fetchArgs[1].body, JSON.stringify(serverData.mf2.note));
	});

	it("Create note form encoded", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({
				Location: serverData.mf2.note.properties.url[0],
			}),
			text: () => "",
			json: () => serverData.mf2.note,
			ok: true,
		}));

		const micropub = new Micropub(fullOptions);
		const noteUrl = await micropub.create(
			{
				h: "entry",
				content: serverData.mf2.note.properties.content[0],
			},
			"form",
		);
		assert.equal(noteUrl, serverData.mf2.note.properties.url[0]);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(fetchArgs[0], fullOptions.micropubEndpoint);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "POST");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(
			fetchHeaders.get("content-type"),
			"application/x-www-form-urlencoded;charset=UTF-8",
		);
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
		assert.equal(
			fetchArgs[1].body,
			`h=entry&content=${encodeURIComponent(serverData.mf2.note.properties.content[0])}`,
		);
	});

	it("Update note", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({
				Location: serverData.mf2.note.properties.url[0],
			}),
			text: () => "",
			json: () => serverData.mf2.note,
			ok: true,
		}));
		const micropub = new Micropub(fullOptions);
		const res = await micropub.update(serverData.mf2.note.properties.url[0], {
			replace: { content: ["Replaced content"] },
		});
		assert.ok(res);
		assert.equal(res, serverData.mf2.note.properties.url[0]);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(fetchArgs[0], fullOptions.micropubEndpoint);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "POST");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("content-type"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
		assert.deepStrictEqual(JSON.parse(fetchArgs[1].body as string), {
			replace: { content: ["Replaced content"] },
			action: "update",
			url: serverData.mf2.note.properties.url[0],
		});
	});

	it("Delete note", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({
				Location: serverData.mf2.note.properties.url[0],
			}),
			text: () => "",
			json: () => serverData.mf2.note,
			ok: true,
		}));
		const micropub = new Micropub(fullOptions);
		const res = await micropub.delete(serverData.mf2.note.properties.url[0]);
		assert.ok(res);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(fetchArgs[0], fullOptions.micropubEndpoint);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "POST");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("content-type"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
		assert.deepStrictEqual(JSON.parse(fetchArgs[1].body as string), {
			action: "delete",
			url: serverData.mf2.note.properties.url[0],
		});
	});

	it("Undelete note", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 201,
			headers: new Headers({
				Location: serverData.mf2.note.properties.url[0],
			}),
			text: () => "",
			json: () => serverData.mf2.note,
			ok: true,
		}));

		const micropub = new Micropub(fullOptions);
		const noteUrl = serverData.mf2.note.properties.url[0];
		const undeleteUrl = await micropub.undelete(noteUrl);
		assert.equal(undeleteUrl, noteUrl);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(fetchArgs[0], fullOptions.micropubEndpoint);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "POST");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("content-type"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
		assert.deepStrictEqual(JSON.parse(fetchArgs[1].body as string), {
			action: "undelete",
			url: serverData.mf2.note.properties.url[0],
		});
	});

	it("Post media", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 201,
			headers: new Headers({
				Location: serverData.fileUrl,
			}),
			text: () => "",
			json: () => "",
			ok: true,
		}));

		const micropub = new Micropub(fullOptions);
		const filePath = join(__dirname, "..", testImageName);
		const buffer = readFileSync(filePath);
		const url = await micropub.postMedia(new Blob([buffer]));
		assert.equal(url, serverData.fileUrl);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(fetchArgs[0], fullOptions.mediaEndpoint);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "POST");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
		// Make sure body is FormData and content-type header not set
		assert.ok(fetchArgs[1].body instanceof FormData);
		assert.equal(fetchHeaders.get("content-type"), null);
	});

	it("Query config", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({
				"content-type": "application/json",
			}),
			text: () => "",
			json: () => serverData.micropubConfig,
			ok: true,
		}));

		const micropub = new Micropub(fullOptions);
		const config = await micropub.query("config");
		assert.deepEqual(config, serverData.micropubConfig);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(fetchArgs[0], `${fullOptions.micropubEndpoint}?q=config`);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "GET");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("accept"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
	});

	it("Query syndication targets", async () => {
		const syndicateTo = {
			"syndicate-to": serverData.micropubConfig["syndicate-to"],
		};
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({
				"content-type": "application/json",
			}),
			text: () => "",
			json: () => syndicateTo,
			ok: true,
		}));

		const micropub = new Micropub(fullOptions);
		const result = await micropub.query("syndicate-to");
		assert.deepEqual(result, syndicateTo);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(
			fetchArgs[0],
			`${fullOptions.micropubEndpoint}?q=syndicate-to`,
		);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "GET");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("accept"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
	});

	it("Query handles error", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 400,
			headers: new Headers({
				"content-type": "application/json",
			}),
			text: () => "",
			json: () => ({
				error: "invalid_request",
				error_description: "Unsupported query",
			}),
			ok: false,
		}));

		const micropub = new Micropub(fullOptions);
		try {
			await micropub.query("throw-error");
			throw new Error("Test failed, did not throw expected error");
		} catch (err: unknown) {
			assert.ok(err instanceof MicropubError);
			assert.equal(
				err.message,
				"throw-error query did not return successfully",
			);
			assert.equal(err.status, 400);
		}

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(fetchArgs[0], `${fullOptions.micropubEndpoint}?q=throw-error`);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "GET");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("accept"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
	});

	it("Query category list", async () => {
		const categories = { categories: serverData.micropubConfig.categories };
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({
				"content-type": "application/json",
			}),
			text: () => "",
			json: () => categories,
			ok: true,
		}));

		const micropub = new Micropub(fullOptions);
		const targets = await micropub.query("category");
		assert.deepEqual(targets, categories);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(fetchArgs[0], `${fullOptions.micropubEndpoint}?q=category`);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "GET");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("accept"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
	});

	it("Query source", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({
				"content-type": "application/json",
			}),
			text: () => "",
			json: () => serverData.mf2.note,
			ok: true,
		}));

		const micropub = new Micropub(fullOptions);
		const post = await micropub.querySource(
			serverData.mf2.note.properties.url[0],
		);
		assert.deepEqual(post, serverData.mf2.note);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(
			fetchArgs[0],
			`${fullOptions.micropubEndpoint}?q=source&url=${encodeURIComponent(serverData.mf2.note.properties.url[0])}`,
		);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "GET");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("accept"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
	});

	it("Query source content property", async () => {
		const contentResponse = {
			properties: {
				content: serverData.mf2.note.properties.content,
			},
		};
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({
				"content-type": "application/json",
			}),
			text: () => "",
			json: () => contentResponse,
			ok: true,
		}));

		const micropub = new Micropub(fullOptions);
		const res = await micropub.querySource(
			serverData.mf2.note.properties.url[0],
			["content"],
		);
		assert.deepEqual(res, contentResponse);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(
			fetchArgs[0],
			`${fullOptions.micropubEndpoint}?q=source&url=${encodeURIComponent(serverData.mf2.note.properties.url[0])}&properties[]=content`,
		);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "GET");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("accept"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
	});

	it("Query source list", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({
				"content-type": "application/json",
			}),
			text: () => "",
			json: () => ({ items: serverData.mf2.list }),
			ok: true,
		}));

		const micropub = new Micropub(fullOptions);
		const { items } = await micropub.querySource();
		assert.deepEqual(items, serverData.mf2.list);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(fetchArgs[0], `${fullOptions.micropubEndpoint}?q=source`);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "GET");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("accept"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
	});

	it("Custom query source", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 200,
			headers: new Headers({
				"content-type": "application/json",
			}),
			text: () => "",
			json: () => ({ items: [serverData.mf2.note] }),
			ok: true,
		}));

		const micropub = new Micropub(fullOptions);
		const { items } = await micropub.querySource({ "post-type": "note" });
		assert.deepEqual(items, [serverData.mf2.note]);

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(
			fetchArgs[0],
			`${fullOptions.micropubEndpoint}?q=source&post-type=note`,
		);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "GET");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("accept"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
	});

	it("Query source returns error", async () => {
		const fetchMock = mock.method(global, "fetch", () => ({
			status: 400,
			headers: new Headers({
				"content-type": "application/json",
			}),
			text: () => "",
			json: () => ({
				error: "invalid_request",
				error_description: "The post with the requested URL was not found",
			}),
			ok: false,
		}));

		const micropub = new Micropub(fullOptions);
		try {
			await micropub.querySource("doesnt-exist");
			throw new Error("Test failed, did not throw expected error");
		} catch (err: unknown) {
			assert.ok(err instanceof MicropubError);
			assert.equal(err.message, "Query source did not return successfully");
			assert.equal(err.status, 400);
		}

		const fetchArgs = fetchMock.mock.calls[0].arguments;
		if (fetchArgs[1] === undefined) {
			throw new Error("Fetch args not set");
		}
		assert.equal(
			fetchArgs[0],
			`${fullOptions.micropubEndpoint}?q=source&url=doesnt-exist`,
		);
		assert.equal(fetchArgs.length, 2);
		assert.equal(fetchArgs[1].method, "GET");
		const fetchHeaders = fetchArgs[1].headers as Headers;
		if (fetchArgs[1].headers === undefined) {
			throw new Error("Headers not set");
		}
		assert.equal(fetchHeaders.get("accept"), "application/json");
		assert.equal(
			fetchHeaders.get("authorization"),
			`Bearer ${fullOptions.token}`,
		);
	});
});
