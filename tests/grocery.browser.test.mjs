import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const origin = process.env.COOKD_BROWSER_ORIGIN ?? "http://127.0.0.1:4217";
const mailpit = process.env.COOKD_BROWSER_MAILPIT ?? "http://127.0.0.1:54324";
const chrome =
  process.env.COOKD_CHROME ??
  {
    win32: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  }[process.platform] ??
  "google-chrome";

async function until(check, message) {
  const deadline = Date.now() + 18_000;
  let cause;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      cause = error;
    }
    await delay(90);
  }
  throw new Error(message, { cause });
}

async function launchBrowser(t) {
  const profile = await mkdtemp(
    join(await realpath(tmpdir()), "cookd-grocery-"),
  );
  const child = spawn(
    chrome,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "--no-first-run",
      "--no-default-browser-check",
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  let launchError;
  const exited = new Promise((resolve) => {
    child.once("exit", resolve);
    child.once("error", (error) => {
      launchError = error;
      resolve();
    });
  });

  let socket;
  let sequence = 0;
  t.after(async () => {
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ id: ++sequence, method: "Browser.close" }));
      await Promise.race([exited, delay(2_000)]);
    }
    socket?.close();
    if (child.pid && child.exitCode === null && child.signalCode === null)
      child.kill();
    await exited;
    await rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 100,
    });
  });

  const [port, path] = await until(async () => {
    if (launchError) throw launchError;
    const address = await readFile(join(profile, "DevToolsActivePort"), "utf8");
    return address.trim().split(/\r?\n/);
  }, "Chrome did not start. Set COOKD_CHROME to the Chrome or Chromium executable.");

  socket = new WebSocket("ws://127.0.0.1:" + port + path);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const pending = new Map();
  socket.addEventListener("message", (event) => {
    const { id, error, result } = JSON.parse(event.data);
    const call = pending.get(id);
    if (!call) return;
    pending.delete(id);
    if (error) call.reject(new Error(error.message));
    else call.resolve(result);
  });
  socket.addEventListener("close", () => {
    for (const call of pending.values())
      call.reject(new Error("Chrome disconnected during the grocery check."));
    pending.clear();
  });

  function send(method, params = {}, sessionId) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      socket.send(JSON.stringify({ id, method, params, sessionId }));
      pending.set(id, { resolve, reject });
    });
  }

  return async function newPage(width, mobile = false) {
    const { browserContextId } = await send("Target.createBrowserContext");
    const { targetId } = await send("Target.createTarget", {
      url: "about:blank",
      browserContextId,
    });
    const { sessionId } = await send("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const call = (method, params) => send(method, params, sessionId);
    const viewport = (width) =>
      call("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        deviceScaleFactor: 1,
        mobile,
      });
    await call("Page.enable");
    await viewport(width);
    if (mobile)
      await call("Emulation.setTouchEmulationEnabled", { enabled: true });

    async function evaluate(fn, ...args) {
      const { result, exceptionDetails } = await call("Runtime.evaluate", {
        expression: "(" + fn + ")(..." + JSON.stringify(args) + ")",
        returnByValue: true,
        awaitPromise: true,
      });
      if (exceptionDetails)
        throw new Error(
          exceptionDetails.exception?.description ?? exceptionDetails.text,
        );
      return result.value;
    }

    async function key(key) {
      const keys = {
        Backspace: 8,
        Tab: 9,
        Enter: 13,
        Escape: 27,
        ArrowUp: 38,
        ArrowDown: 40,
      };
      const params = { key, code: key, windowsVirtualKeyCode: keys[key] };
      await call(
        "Input.dispatchKeyEvent",
        key === "Enter"
          ? { ...params, type: "keyDown", text: "\r" }
          : { ...params, type: "rawKeyDown" },
      );
      await call("Input.dispatchKeyEvent", { ...params, type: "keyUp" });
    }

    return {
      evaluate,
      key,
      viewport,
      async hover(selector) {
        await call("Page.bringToFront");
        const [x, y] = await evaluate((selector) => {
          const rect = document.querySelector(selector).getBoundingClientRect();
          return [rect.left + rect.width / 2, rect.top + rect.height / 2];
        }, selector);
        await call("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      },
      async accessibleName(selector) {
        const { root } = await call("DOM.getDocument");
        const { nodeId } = await call("DOM.querySelector", {
          nodeId: root.nodeId,
          selector,
        });
        const { nodes } = await call("Accessibility.getPartialAXTree", {
          nodeId,
          fetchRelatives: false,
        });
        return nodes[0].name?.value;
      },
      async drag(handle, target, edge, touch = false) {
        await call("Page.bringToFront");
        const [start, end] = await evaluate(
          (handle, target, edge) => {
            const source = document.querySelector(handle);
            const destination = document.querySelector(target);
            destination.scrollIntoView({ block: "nearest" });
            const from = source.getBoundingClientRect();
            const to = destination.getBoundingClientRect();
            const x = Math.round(from.left + from.width / 2);
            return [
              { x, y: Math.round(from.top + from.height / 2) },
              { x, y: Math.round(edge === "top" ? to.top + 4 : to.bottom - 4) },
            ];
          },
          handle,
          target,
          edge,
        );
        if (touch) {
          await call("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: [start],
          });
          await call("Input.dispatchTouchEvent", {
            type: "touchMove",
            touchPoints: [end],
          });
          await call("Input.dispatchTouchEvent", {
            type: "touchEnd",
            touchPoints: [],
          });
        } else {
          await call("Input.dispatchMouseEvent", {
            type: "mouseMoved",
            ...start,
          });
          await call("Input.dispatchMouseEvent", {
            type: "mousePressed",
            button: "left",
            buttons: 1,
            clickCount: 1,
            ...start,
          });
          for (const point of [{ x: start.x, y: start.y + 8 }, end]) {
            await call("Input.dispatchMouseEvent", {
              type: "mouseMoved",
              button: "left",
              buttons: 1,
              ...point,
            });
          }
          await until(
            () =>
              evaluate(
                () =>
                  document.querySelector(
                    ".grocery-items [data-drop-target=true]",
                  ) !== null,
              ),
            "Dragging a grocery handle should highlight the drop row.",
          );
          await call("Input.dispatchMouseEvent", {
            type: "mouseReleased",
            button: "left",
            clickCount: 1,
            ...end,
          });
        }
      },
      async screenshot(path) {
        const { data } = await call("Page.captureScreenshot", {
          format: "png",
        });
        await writeFile(path, Buffer.from(data, "base64"));
      },
      async open(path = "/") {
        await call("Page.navigate", { url: new URL(path, origin).href });
      },
      async click(label, selector = "button") {
        await until(
          () =>
            evaluate(
              (label, selector) => {
                const button = Array.from(
                  document.querySelectorAll(selector),
                ).find(
                  (element) =>
                    !element.disabled &&
                    element.getClientRects().length &&
                    element.textContent.trim() === label,
                );
                if (!button) return false;
                button.click();
                return true;
              },
              label,
              selector,
            ),
          "Control unavailable: " + label,
        );
      },
      async text(snippet, selector) {
        await until(
          () =>
            evaluate(
              (snippet, selector) =>
                document.querySelector(selector)?.innerText.includes(snippet),
              snippet,
              selector,
            ),
          "Missing visible text: " + snippet,
        );
      },
      async fill(selector, value) {
        await until(
          () =>
            evaluate((selector) => {
              const input = document.querySelector(selector);
              if (!input || input.readOnly || input.disabled) return false;
              input.focus();
              input.select();
              return true;
            }, selector),
          "Input unavailable: " + selector,
        );
        if (value) await call("Input.insertText", { text: value });
        else await key("Backspace");
      },
      async api(path, method = "GET", body) {
        const result = await evaluate(
          async (path, method, body) => {
            const response = await fetch("/api/" + path, {
              method,
              headers:
                body === null
                  ? undefined
                  : { "Content-Type": "application/json" },
              body: body === null ? undefined : JSON.stringify(body),
            });
            return { ok: response.ok, data: await response.json() };
          },
          path,
          method,
          body ?? null,
        );
        assert.ok(
          result.ok,
          path + " " + method + ": " + JSON.stringify(result.data),
        );
        return result.data;
      },
    };
  };
}

const password = "Cookd-local-browser-check-35!";
function testAccount(name) {
  const suffix = crypto.randomUUID().slice(0, 8);
  return {
    name: name + " " + suffix,
    email: "cookd." + suffix + "@example.com",
  };
}

async function authEmailLink(account, subject, fragment) {
  return until(async () => {
    const { messages } = await fetch(mailpit + "/api/v1/messages").then(
      (response) => response.json(),
    );
    const match = messages.find(
      (message) =>
        message.Subject === subject &&
        message.To.some(({ Address }) => Address === account.email),
    );
    if (!match) return;
    const { HTML } = await fetch(mailpit + "/api/v1/message/" + match.ID).then(
      (response) => response.json(),
    );
    return [...HTML.matchAll(/href="([^"]+)"/g)]
      .map((match) => match[1])
      .find((url) => url.startsWith(`${origin}/#${fragment}=`));
  }, `Mailpit did not receive ${subject}.`);
}

async function signUp(page, account, { checkPasswordMatch = false } = {}) {
  await page.open();
  await page.click("Se connecter", "header a");
  await page.click("Créer un compte", "main a");
  await page.fill('[name="displayName"]', account.name);
  await page.fill('[name="email"]', account.email);
  await page.fill('[name="password"]', password);
  if (checkPasswordMatch) {
    await page.fill('[name="passwordConfirmation"]', password + "different");
    await page.click("Créer mon compte");
    await page.text("Les mots de passe ne correspondent pas", "[role=alert]");
  }
  await page.fill('[name="passwordConfirmation"]', password);
  await page.click("Créer mon compte");
  await page.text("Consultez votre boîte de réception", "[role=status]");

  await page.open(
    await authEmailLink(
      account,
      "Confirmez votre adresse courriel Cookd",
      "confirmation",
    ),
  );
  await page.click("Confirmer mon adresse courriel");
  await openGroceries(page);
}

async function openGroceries(page) {
  await page.click("Épicerie", "nav button");
  await page.text("Épicerie", "#grocery-heading");
}

async function fieldValue(page, selector, value) {
  await until(
    () =>
      page.evaluate(
        (selector, value) => document.querySelector(selector)?.value === value,
        selector,
        value,
      ),
    `Expected ${selector} to contain ${JSON.stringify(value)}.`,
  );
}

async function groceryOrder(page, expected) {
  await until(
    () =>
      page.evaluate((expected) => {
        const inputs = document.querySelectorAll(
          ".grocery-items [data-row-id] input",
        );
        return (
          JSON.stringify(Array.from(inputs, (input) => input.value)) ===
          JSON.stringify(expected)
        );
      }, expected),
    "Expected the grocery order " + expected.join(", "),
  );
}

async function assertLayout(page, itemName) {
  const layout = await page.evaluate((itemName) => {
    const list = document.querySelector(".grocery-items");
    const row = Array.from(
      list.querySelectorAll(":scope > li[data-row-id]"),
    ).find((row) => row.querySelector("input").value === itemName);
    const bounds = list.getBoundingClientRect();
    const controls = Array.from(
      row.querySelectorAll("input, button"),
      (control) => control.getBoundingClientRect(),
    );
    return {
      noOverflow: document.documentElement.scrollWidth <= innerWidth,
      fillsContent:
        bounds.width ===
        list.closest(".grocery-page").getBoundingClientRect().width,
      entryAtEnd: list.lastElementChild.dataset.entry === "true",
      controlsFit: controls.every(
        ({ left, right, height }) =>
          left >= bounds.left && right <= bounds.right && height >= 44,
      ),
      controlsShareRow: controls.every(({ top }) => top === controls[0].top),
    };
  }, itemName);
  assert.deepEqual(layout, {
    noOverflow: true,
    fillsContent: true,
    entryAtEnd: true,
    controlsFit: true,
    controlsShareRow: true,
  });
}

async function compareRecipeAndGroceries(page, recipeId) {
  await page.viewport(1560);
  await page.evaluate((recipeId) => {
    const comparison = document.createElement("div");
    comparison.style.cssText =
      "display: grid; grid-template-columns: 1fr 1fr; gap: 2px; background: #c4cbc2";
    for (const [name, path] of [
      ["Recette", "/?view=recipe&recipe=" + recipeId],
      ["Épicerie", "/?view=shopping"],
    ]) {
      const frame = document.createElement("iframe");
      frame.title = name;
      frame.src = path;
      frame.style.cssText = "height: 100vh; width: 100%; border: 0";
      comparison.append(frame);
    }
    document.body.replaceChildren(comparison);
  }, recipeId);
  await until(
    () =>
      page.evaluate(() => {
        const recipe = document.querySelector("iframe").contentDocument;
        const edit = [...recipe.querySelectorAll("button")].find(
          (button) =>
            button.textContent.trim() === "Modifier la recette" &&
            !button.disabled,
        );
        if (!edit) return false;
        edit.click();
        return true;
      }),
    "The side-by-side recipe editor should open.",
  );
  await until(
    () =>
      page.evaluate(() => {
        const [recipeFrame, groceryFrame] = document.querySelectorAll("iframe");
        const recipe = recipeFrame.contentDocument.querySelector(
          ".cookbook-editor-list",
        );
        const grocery =
          groceryFrame.contentDocument.querySelector(".grocery-items");
        if (!recipe || !grocery) return false;
        const rowStyle = (list) => {
          const row = list.querySelector("li[data-row-id]");
          const style = row.ownerDocument.defaultView.getComputedStyle(row);
          const inputStyle = row.ownerDocument.defaultView.getComputedStyle(
            row.querySelector("input"),
          );
          return [
            style.height,
            style.borderBottom,
            style.gap,
            inputStyle.font,
            inputStyle.borderBottom,
            ["input", ".cookbook-quantity", ".cookbook-remove-row"].map(
              (selector) =>
                row.querySelector(selector).getBoundingClientRect().height,
            ),
          ];
        };
        if (
          JSON.stringify(rowStyle(recipe)) !== JSON.stringify(rowStyle(grocery))
        )
          return false;
        recipeFrame.contentDocument.activeElement.blur();
        recipeFrame.contentWindow.scrollTo(0, 0);
        return true;
      }),
    "Side-by-side ingredient and grocery rows should have the same height, spacing, typography and dividers.",
  );
  const comparison = process.env.COOKD_GROCERY_COMPARISON;
  if (comparison) await page.screenshot(comparison);
}

test(
  "the kitchen header, account settings, and pantry work in the new layouts",
  { timeout: 120_000 },
  async (t) => {
    const newPage = await launchBrowser(t);
    const page = await newPage(1280);
    const cook = testAccount("Cuisine et provisions");
    const renamed = `${cook.name} révisée`;
    const openProfileMenu = () =>
      page.evaluate(() => document.querySelector(".profile-trigger").click());
    await signUp(page, cook);
    await page.text(
      "Coller du texte",
      ".grocery-heading-actions .dotted-button",
    );
    assert.equal(
      await page.evaluate(
        () =>
          getComputedStyle(
            document.querySelector(".grocery-heading-actions .dotted-button"),
          ).borderTopStyle,
      ),
      "dotted",
    );
    await page.text(cook.name, ".profile-name");
    await page.evaluate(() =>
      document.querySelector(".profile-trigger").focus(),
    );
    await page.key("ArrowDown");
    await page.text("Ma cuisine", ".profile-dropdown");
    await page.key("Escape");
    assert.equal(
      await page.evaluate(() =>
        document.activeElement.matches(".profile-trigger"),
      ),
      true,
    );
    await openProfileMenu();
    await page.click("Ma cuisine", ".profile-dropdown button");
    await page.text("Ma cuisine", ".kitchen-settings h1");
    await page.text(cook.email, ".account-email");
    await page.text("Ajouter une photo", ".profile-photo .ghost-button");
    assert.deepEqual(
      await page.evaluate(() =>
        Array.from(
          document.querySelectorAll(
            ".profile-photo .ghost-button, .settings-section:last-child > .filled-button",
          ),
          (button) => getComputedStyle(button).backgroundColor,
        ),
      ),
      ["rgba(0, 0, 0, 0)", "rgb(29, 72, 46)"],
    );
    assert.equal(
      await page.evaluate(() =>
        document
          .querySelector(".kitchen-settings")
          .innerText.includes("Actualiser les réglages"),
      ),
      false,
    );
    await page.fill(".profile-rename input", renamed);
    await page.click("Enregistrer le nom");
    await page.text(renamed, ".profile-name");
    const settings = ".kitchen-settings .settings-section:last-child";
    assert.equal(
      await page.evaluate(
        (settings) =>
          document.querySelectorAll(`${settings} [role=combobox]`).length,
        settings,
      ),
      3,
    );
    assert.equal(
      await page.evaluate(
        (settings) => document.querySelectorAll(`${settings} input`).length,
        settings,
      ),
      3,
    );
    const temperatureUnit = `${settings} .dropdown-field:last-child .dropdown-trigger`;
    await page.evaluate(
      (selector) => document.querySelector(selector).focus(),
      temperatureUnit,
    );
    await page.key("ArrowDown");
    await page.text("Fahrenheit", ".dropdown-panel:popover-open");
    assert.equal(
      await page.evaluate((selector) => {
        const trigger = document
          .querySelector(selector)
          .getBoundingClientRect();
        const popup = document
          .querySelector(".dropdown-panel:popover-open")
          .getBoundingClientRect();
        return (
          Math.abs(trigger.width - popup.width) < 1 &&
          Math.abs(trigger.left - popup.left) < 1
        );
      }, temperatureUnit),
      true,
    );
    await page.key("Escape");
    await page.text("Celsius", temperatureUnit);
    await page.key("ArrowDown");
    await page.key("ArrowDown");
    await page.key("Enter");
    await page.click("Enregistrer les réglages");
    await page.text("Réglages enregistrés", "#settings-feedback");
    assert.equal(
      (await page.api("preferences")).preferences.temperatureDisplay,
      "F",
    );
    await page.text("Fahrenheit", temperatureUnit);

    const flour = await page.api("ingredients", "POST", {
      id: crypto.randomUUID(),
      name: "Farine",
      defaultUnit: "g",
      conversionRates: [],
      packageAmount: null,
    });
    await page.click("Garde-manger", "nav button");
    await page.text("Garde-manger", ".pantry-page h1");
    const dialog = ".cookbook-quantity-dialog";
    const amountInput = dialog + ' input[aria-label="Quantité"]';
    const flourStock = async () =>
      (await page.api("pantry")).find(
        ({ ingredientId }) => ingredientId === flour.id,
      );
    const stockAmount = ".provisions-stock .cookbook-quantity";
    const done = () => page.click("Terminé", dialog + " button");
    await page.fill("#pantry-add-name", "Farine");
    await page.click("+ Ajouter", ".provisions-add button");
    await page.text("Quantité · Farine", dialog);
    assert.equal(await flourStock(), undefined);
    await done();
    await page.text("0 g", stockAmount);
    assert.equal((await flourStock()).quantities[0].amount, 0);
    await page.click("0 g", stockAmount);
    await page.click("tasse", dialog + " button");
    await page.fill(amountInput, "1/2");
    await done();
    await page.text("Indiquez la conversion vers l’unité par défaut", dialog);
    await fieldValue(page, amountInput, "1/2");
    const rate = dialog + " .conversion-input input";
    await page.fill(rate, "-1");
    await done();
    await page.text("Entrez un taux de conversion supérieur à zéro", dialog);
    await page.fill(rate, "200");
    await page.key("Escape");
    assert.equal((await flourStock()).quantities[0].amount, 0);
    assert.deepEqual(
      (await page.api("ingredients")).find(({ id }) => id === flour.id)
        .conversionRates,
      [],
    );

    await page.viewport(320);
    await page.click("0 g", stockAmount);
    await page.click("tasse", dialog + " button");
    await page.fill(amountInput, "1/2");
    await page.fill(rate, "200");
    await page.key("Enter");
    await page.text("0,5 tasse", stockAmount);
    assert.deepEqual((await flourStock()).quantities[0], {
      amount: 0.5,
      unit: "cup",
    });
    assert.deepEqual(
      (await page.api("ingredients")).find(({ id }) => id === flour.id)
        .conversionRates,
      [{ from: "cup", to: "g", factor: 200 }],
    );
    await page.click("0,5 tasse", stockAmount);
    await page.click("ml", dialog + " button");
    await page.fill(amountInput, "0");
    await done();
    await page.text("0 ml", stockAmount);
    assert.equal((await flourStock()).quantities[0].amount, 0);
    await page.viewport(1280);
    await page.click("Gérer les ingrédients");
    await page.text("Gérer les ingrédients", "#main h1");
    await page.click("Modifier", 'button[aria-label="Modifier : Farine"]');
    await page.click("Supprimer l’ingrédient");
    await page.click("Confirmer la suppression");
    await page.text(
      "Cet ingrédient est encore utilisé",
      'dialog[aria-label="Supprimer l’ingrédient ?"]',
    );
    await page.click(
      "Annuler",
      'dialog[aria-label="Supprimer l’ingrédient ?"] button',
    );
    assert.ok(await flourStock());
    await page.click("Fermer", 'button[aria-label="Fermer : Farine"]');

    await page.click("Modifier", 'button[aria-label="Modifier : Farine"]');
    await page.fill('input[aria-label="Autre nom"]', "Flour");
    await page.key("Enter");
    await page.text("Aussi : Flour", ".ingredient-management-name");
    await page.fill('input[aria-label="Chercher un ingrédient"]', "flours");
    await page.text("Farine", ".ingredient-management-name");
    for (const width of [1280, 320]) {
      await page.viewport(width);
      assert.equal(
        await page.evaluate(() => {
          const row = document.querySelector(".ingredient-management-package");
          const bounds = row.getBoundingClientRect();
          const controls = Array.from(row.children, (child) =>
            child.getBoundingClientRect(),
          );
          return controls.every(
            ({ x, right, y, height }) =>
              x >= bounds.x &&
              right <= bounds.right &&
              Math.abs(
                y + height / 2 - (controls[0].y + controls[0].height / 2),
              ) < 1,
          );
        }),
        true,
        `Package format should fit on one line at ${width}px`,
      );
    }
    await page.viewport(1280);
    await page.fill('input[aria-label="Quantité dans un format"]', "2500");
    await page.key("Enter");
    await page.text("1 emballage = 2500 g", ".ingredient-management-name");
    await page.click("Flour ×", 'button[aria-label="Retirer le nom Flour"]');
    await page.text("Aucun ingrédient trouvé.", ".ingredient-management");
    await page.click("+ Ajouter un ingrédient");
    const ingredientDialog = 'dialog[aria-label="Ajouter un ingrédient"]';
    await page.text("Unité par défaut", ingredientDialog);
    await page.evaluate(
      (selector) =>
        document.querySelector(`${selector} .dropdown-trigger`).focus(),
      ingredientDialog,
    );
    await page.key("ArrowDown");
    await page.text("ml", ".dropdown-panel:popover-open");
    await page.key("Escape");
    assert.equal(
      await page.evaluate(() =>
        document.querySelector(".dropdown-panel:popover-open"),
      ),
      null,
    );
    assert.equal(
      await page.evaluate(
        (selector) => document.querySelector(selector).open,
        ingredientDialog,
      ),
      true,
    );
    await page.key("Escape");

    const unused = await page.api("ingredients", "POST", {
      id: crypto.randomUUID(),
      name: "Camomille",
      defaultUnit: "g",
      conversionRates: [],
      packageAmount: null,
    });
    await page.click("← Retour au garde-manger");
    await page.click("Gérer les ingrédients");
    await page.click("Modifier", 'button[aria-label="Modifier : Camomille"]');
    await page.click("Supprimer l’ingrédient");
    await page.click("Confirmer la suppression");
    await until(
      async () =>
        !(await page.api("ingredients")).some(({ id }) => id === unused.id),
      "An unused ingredient can be deleted",
    );

    async function checkPageLayout(title, viewportWidth) {
      await page.text(title, "#main h1");
      const layout = await page.evaluate(() => {
        const page = document
          .querySelector("#main > .cookbook")
          .getBoundingClientRect();
        const body = document.body.getBoundingClientRect();
        return {
          fits: document.documentElement.scrollWidth <= innerWidth,
          centered:
            Math.abs(page.left + page.right - body.left - body.right) < 1,
          gap:
            document.querySelector("#main h1").getBoundingClientRect().top -
            document.querySelector(".kitchen-header").getBoundingClientRect()
              .bottom,
        };
      });
      assert.equal(
        layout.fits,
        true,
        `${title} should fit at ${viewportWidth}px`,
      );
      assert.equal(
        layout.gap,
        viewportWidth === 1280 ? 32 : 24,
        `${title} should use the page’s top spacing at ${viewportWidth}px`,
      );
      assert.equal(layout.centered, true, `${title} should be centered`);
    }

    for (const width of [1280, 375, 320]) {
      await page.viewport(width);
      await openProfileMenu();
      await page.click("Ma cuisine", ".profile-dropdown button");
      await checkPageLayout("Ma cuisine", width);
      await page.click("Garde-manger", "nav button");
      await checkPageLayout("Garde-manger", width);
      await page.click("Recettes", "nav button");
      await checkPageLayout("Vos recettes", width);
      await page.click("Épicerie", "nav button");
      await checkPageLayout("Épicerie", width);
    }
  },
);

test(
  "password confirmation and reveal work through signup and recovery",
  { timeout: 120_000 },
  async (t) => {
    const newPage = await launchBrowser(t);
    const cook = testAccount("Mot de passe");
    const desktop = await newPage(1260);
    await signUp(desktop, cook, { checkPasswordMatch: true });
    const listAction = ".grocery-heading-actions .text-button";
    await desktop.text("Liste prête", listAction);
    const textColor = (selector) =>
      getComputedStyle(document.querySelector(selector)).color;
    assert.equal(
      await desktop.evaluate(textColor, listAction),
      "rgb(173, 67, 37)",
    );
    await desktop.hover(listAction);
    await until(
      () =>
        desktop
          .evaluate(textColor, listAction)
          .then((color) => color === "rgb(29, 72, 46)"),
      "Text buttons should turn green on hover",
    );
    const page = await newPage(390, true);
    await page.open("/#mot-de-passe-oublie");
    await page.fill('[name="email"]', cook.email);
    await page.click("Envoyer le lien");
    await page.text("vous recevrez un lien", "[role=status]");
    await page.open(
      await authEmailLink(
        cook,
        "Réinitialisez votre mot de passe Cookd",
        "recuperation",
      ),
    );
    await page.text("Nouveau mot de passe", "main h1");
    const nextPassword = password + "Updated";
    const passwordField = '[name="password"]';
    const confirmation = '[name="passwordConfirmation"]';
    await page.fill(passwordField, nextPassword);
    await page.fill(confirmation, nextPassword + "different");
    await page.click("", 'button[aria-label="Afficher le mot de passe"]');
    assert.deepEqual(
      await page.evaluate(
        (first, second) => [
          document.querySelector(first).type,
          document.querySelector(second).type,
        ],
        passwordField,
        confirmation,
      ),
      ["text", "password"],
    );
    await page.click("", 'button[aria-label="Masquer le mot de passe"]');
    await fieldValue(page, passwordField, nextPassword);
    await page.click("Enregistrer");
    await page.text("Les mots de passe ne correspondent pas", "[role=alert]");
    await page.fill(confirmation, nextPassword);
    await page.click("Enregistrer");
    await page.text("Votre mot de passe a été modifié", "[role=status]");
    await page.fill('[name="email"]', cook.email);
    await page.fill(passwordField, nextPassword);
    await page.click("Se connecter");
    await page.text("Vos recettes", "main h1");
  },
);

test(
  "dismissing an expired session opens login and resumes only the same kitchen",
  { timeout: 120_000 },
  async (t) => {
    const newPage = await launchBrowser(t);
    const page = await newPage(1260);
    const other = await newPage(1260);
    const cook = testAccount("Reconnexion");
    const otherCook = testAccount("Autre cuisine");
    const dialog = 'dialog[aria-label="Session expirée"]';
    const recipeName = ".cookbook-form-fields input";
    const draftTitle = "Brouillon à reprendre après connexion";

    async function expireSession() {
      assert.equal(
        await page.evaluate(async () => {
          const response = await fetch("/api/auth/sign-out", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
          });
          return response.status;
        }),
        204,
      );
    }

    async function login(email) {
      await page.text("Connexion", ".public-site h1");
      assert.equal(await page.evaluate(() => location.hash), "#connexion");
      assert.equal(await page.evaluate(() => location.search), "");
      assert.equal(
        await page.evaluate(
          () => document.querySelector("nav")?.checkVisibility() ?? false,
        ),
        false,
      );
      if (email === cook.email) await fieldValue(page, '[name="email"]', email);
      else await page.fill('[name="email"]', email);
      await page.fill('[name="password"]', password);
      await page.click("Se connecter", ".public-site button");
      await until(
        () => page.evaluate(() => !document.querySelector(".public-site")),
        "Successful login should return to the kitchen",
      );
    }

    await signUp(other, otherCook);
    await signUp(page, cook);
    await page.click("Recettes", "nav button");
    await page.click("+ Ajouter votre première recette");
    await page.text("Ajouter une recette", ".cookbook-editor h1");
    await expireSession();
    await page.fill(recipeName, draftTitle);
    await page.text("Session expirée", dialog);
    await page.text("Reconnectez-vous pour reprendre où vous en étiez", dialog);
    await page.click(
      "",
      `${dialog} button[aria-label="Afficher le mot de passe"]`,
    );
    assert.equal(
      await page.evaluate(
        (selector) =>
          document.querySelector(`${selector} [name=password]`).type,
        dialog,
      ),
      "text",
    );
    await page.click("×", `${dialog} button[aria-label="Fermer la fenêtre"]`);
    await login(cook.email);
    await page.text("Ajouter une recette", ".cookbook-editor h1");
    await fieldValue(page, recipeName, draftTitle);
    const draftId = await page.evaluate(() => {
      const params = new URLSearchParams(location.search);
      return params.get("view") === "draft" && params.get("recipe");
    });
    assert.ok(draftId);
    await until(
      async () =>
        (await page.api("draft/" + draftId)).draft?.form.title === draftTitle,
      "The recovered draft should resume autosaving",
    );
    await page.click("← Retour à mes recettes");

    await expireSession();
    await page.click("Garde-manger", "nav button");
    await page.text("Session expirée", dialog);
    await page.key("Escape");
    await login(cook.email);
    await page.text("Garde-manger", "#main h1");
    assert.equal(await page.evaluate(() => location.search), "?view=pantry");

    await expireSession();
    await page.click("Épicerie", "nav button");
    await page.text("Session expirée", dialog);
    await page.key("Escape");
    await login(otherCook.email);
    await page.text("Vos recettes", "#main h1");
    assert.equal(await page.evaluate(() => location.search), "");
    assert.equal((await page.api("me")).email, otherCook.email);
  },
);

test(
  "separate cookbook drafts and account deletion across browser sessions",
  { timeout: 120_000 },
  async (t) => {
    const newPage = await launchBrowser(t);
    const page = await newPage(1260);
    const secondDevice = await newPage(1260);
    const cook = testAccount("Suppression du compte");
    const name = ".cookbook-form-fields input";
    const back = "← Retour à mes recettes";
    const resume = (title) =>
      page.click(
        "Reprendre",
        `button[aria-label="Reprendre le brouillon · ${title}"]`,
      );
    await signUp(page, cook);
    await page.click("Recettes", "nav button");
    await page.click("+ Ajouter votre première recette");
    await page.fill(name, "Pâte à crêpes");
    await page.click(back);
    await page.click("+ Ajouter une recette");
    await page.fill(name, "Galettes");
    await page.fill('.cookbook-form-fields input[inputmode="decimal"]', "1/");
    await page.click(back);
    await page.text("Galettes", ".cookbook-drafts");
    const drafts = await page.api("draft");
    assert.equal(drafts.length, 2);
    const first = drafts.find(({ title }) => title === "Pâte à crêpes");
    const second = drafts.find(({ title }) => title === "Galettes");
    assert.ok(first && second);

    await resume(first.title);
    await page.open("/?view=draft&recipe=" + first.id);
    await fieldValue(page, name, first.title);
    await page.click("Abandonner le brouillon");
    await page.click("Confirmer l’abandon", "dialog button");
    await resume(second.title);
    await fieldValue(page, name, second.title);
    await page.click(back);

    const flour = await page.api("ingredients", "POST", {
      id: crypto.randomUUID(),
      name: "Farine",
      defaultUnit: "g",
      conversionRates: [],
      packageAmount: null,
    });
    const { draft } = await page.api("draft/" + second.id);
    const form = {
      ...draft.form,
      id: crypto.randomUUID(),
      title: "Pain",
      portions: "4",
      ingredients: [
        {
          id: crypto.randomUUID(),
          kind: "amount",
          ingredientId: flour.id,
          amount: "125",
          unit: "g",
        },
      ],
      steps: [{ id: crypto.randomUUID(), text: "Mélanger." }],
    };
    await page.api("draft/" + form.id, "PUT", {
      revision: 0,
      draft: { form, base: null },
    });
    await page.open("/");
    await resume(form.title);
    await page.click("Enregistrer la recette");
    await page.text("Pain", ".cookbook-detail h1");
    await page.click("Recettes", "nav button");
    await page.text(second.title, ".cookbook-drafts");
    assert.deepEqual(await page.api("draft"), [second]);

    const savedPath = "/?view=recipe&recipe=" + form.id;
    await page.open(savedPath);
    await page.click("Modifier la recette");
    await page.fill(name, "Pain de campagne");
    await page.click(back);
    await page.text("Pain de campagne", ".cookbook-drafts");
    await page.open(savedPath);
    await page.click("Reprendre le brouillon");
    await fieldValue(page, name, "Pain de campagne");
    await page.click("Abandonner le brouillon");
    await page.click("Confirmer l’abandon", "dialog button");
    await page.text(second.title, ".cookbook-drafts");
    assert.equal((await page.api("recipes/" + form.id)).title, "Pain");

    const account = await page.api("me");
    await secondDevice.open();
    await secondDevice.api("auth/sign-in", "POST", {
      email: cook.email,
      password,
    });
    assert.deepEqual(await secondDevice.api("draft"), [second]);
    assert.equal(
      (await secondDevice.api("draft/" + second.id)).draft.form.portions,
      "1/",
    );
    assert.equal(
      await page.evaluate(async () => {
        const canvas = document.createElement("canvas");
        const png = await new Promise((resolve) => canvas.toBlob(resolve));
        return (await fetch("/api/me/avatar", { method: "PUT", body: png }))
          .status;
      }),
      200,
    );
    assert.ok((await page.api("me")).avatarVersion);
    const localKey = "cookd:grocery:" + account.id + ":deductions";
    await page.evaluate((key) => localStorage.setItem(key, "true"), localKey);
    await page.evaluate(() =>
      document.querySelector(".profile-trigger").click(),
    );
    await page.click("Ma cuisine", ".profile-dropdown button");
    const dialog = 'dialog[aria-label="Supprimer mon compte"]';
    await page.click("Supprimer mon compte");
    assert.equal(
      await page.evaluate(
        (selector) =>
          document.querySelector(selector + ' button[type="submit"]').disabled,
        dialog,
      ),
      true,
    );
    await page.click("Annuler", dialog + " button");
    assert.equal((await page.api("me")).id, account.id);
    await page.click("Supprimer mon compte");
    await page.fill(dialog + " input", "SUPPRIMER");
    await page.click("Supprimer définitivement", dialog + " button");
    await page.text("Votre compte a été supprimé.", ".public-site .notice");
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), localKey),
      null,
    );
    for (const device of [page, secondDevice]) {
      assert.deepEqual(
        await device.evaluate(async () => [
          (await fetch("/api/me")).status,
          (
            await fetch("/api/auth/refresh", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: "{}",
            })
          ).status,
        ]),
        [401, 401],
      );
    }
  },
);

test(
  "saved groceries work across accounts, sessions and viewport sizes",
  { timeout: 120_000 },
  async (t) => {
    const newPage = await launchBrowser(t);
    const desktop = await newPage(1260);
    const phone = await newPage(390);
    const other = await newPage(1260);
    const cook = testAccount("Épicerie test");
    const name = ".grocery-items [data-entry] input";
    const options = ".grocery-items [data-entry] [role=option]";
    const quantity = ".cookbook-quantity-dialog input[inputmode=decimal]";
    const note = ".grocery-note textarea";
    const noteButtons = ".grocery-note button";
    const longName =
      "Papier parchemin non blanchi pour les grandes plaques de cuisson et la préparation des repas en famille";

    await signUp(desktop, cook);
    const milk = await desktop.api("ingredients", "POST", {
      id: crypto.randomUUID(),
      name: "Lait",
      defaultUnit: "ml",
      packageAmount: null,
      conversionRates: [],
    });
    const recipe = {
      id: crypto.randomUUID(),
      title: "Crêpes du dimanche",
      portions: "4",
      prepMinutes: "",
      cookMinutes: "",
      notes: "",
      favourite: false,
      ingredients: [
        {
          id: crypto.randomUUID(),
          ingredientId: milk.id,
          kind: "amount",
          amount: "250",
          unit: "ml",
        },
      ],
      steps: [{ id: crypto.randomUUID(), text: "Mélanger et cuire." }],
    };
    const draft = { form: recipe, base: null };
    const storedDraft = await desktop.api("draft/" + recipe.id, "PUT", {
      revision: 0,
      draft,
    });
    await desktop.api("recipes", "POST", {
      revision: storedDraft.revision,
      draft,
    });
    await desktop.open("/?view=shopping");

    await desktop.fill(name, "Dentifrice");
    await desktop.click("Ajouter « Dentifrice »", options);
    await desktop.click("Quantité", ".grocery-items .cookbook-quantity");
    await desktop.fill(quantity, "2");
    await desktop.click("Terminé", ".cookbook-quantity-dialog button");
    await desktop.text("2 unités", ".grocery-items .cookbook-quantity");
    await fieldValue(desktop, name, "");
    assert.equal((await desktop.api("ingredients")).length, 1);
    const {
      items: [toothpaste],
    } = await desktop.api("grocery-list");
    assert.equal(toothpaste.ingredientId, null);
    assert.equal(toothpaste.amount, 2);

    await desktop.fill(note, "Tubes sans menthe");
    await desktop.click("Enregistrer", noteButtons);
    await fieldValue(desktop, note, "Tubes sans menthe");

    await phone.open("/#connexion");
    await phone.fill('[name="email"]', cook.email);
    await phone.fill('[name="password"]', password);
    await phone.click("Se connecter");
    await openGroceries(phone);
    await fieldValue(phone, ".grocery-items [data-row-id] input", "Dentifrice");
    await fieldValue(phone, note, "Tubes sans menthe");
    await phone.fill(note, "Saisie encore visible");

    await desktop.click("2 unités", ".grocery-items .cookbook-quantity");
    for (const invalid of ["0", "-2"]) {
      await desktop.fill(quantity, invalid);
      await desktop.text("Quantité non reconnue", ".cookbook-quantity-dialog");
    }
    await desktop.click(
      "Effacer la quantité",
      ".cookbook-quantity-dialog button",
    );
    await desktop.click("Terminé", ".cookbook-quantity-dialog button");
    await until(
      async () => (await desktop.api("grocery-list")).items[0].amount === null,
      "A blank quantity should be saved as null.",
    );

    await phone.click("Enregistrer", noteButtons);
    await phone.text(
      "La liste a changé sur un autre appareil",
      ".grocery-note",
    );
    assert.equal(
      await phone.evaluate(
        (selector) => document.querySelector(selector).value,
        note,
      ),
      "Saisie encore visible",
    );
    await phone.click("Charger la dernière version");
    await fieldValue(phone, note, "Tubes sans menthe");

    await signUp(other, testAccount("Autre épicerie test"));
    assert.deepEqual(await other.api("grocery-list"), {
      version: 0,
      shoppingRunId: null,
      items: [],
      note: "",
      state: "EDIT",
    });

    await phone.fill(name, "Lai");
    await phone.text("Lait", ".grocery-items [data-entry] [role=listbox]");
    await phone.key("ArrowDown");
    await phone.key("Enter");
    const milkRow = ".grocery-items li[data-row-id]:nth-child(2)";
    await fieldValue(phone, milkRow + " input", "Lait");
    await phone.click("— ml", milkRow + " .cookbook-quantity");
    assert.equal(
      await phone.evaluate(
        () =>
          document.querySelector(".cookbook-unit-options [aria-pressed=true]")
            .textContent,
      ),
      "ml",
    );
    await phone.click("tasse", ".cookbook-unit-options button");
    await phone.click("½", ".cookbook-options button");
    await phone.key("Enter");
    await phone.text("0,5 tasse", milkRow + " .cookbook-quantity");
    const linked = (await phone.api("grocery-list")).items.find(
      (item) => item.ingredientId === milk.id,
    );
    assert.equal(linked.unit, "cup");
    assert.equal(linked.amount, 0.5);
    await phone.click("0,5 tasse", milkRow + " .cookbook-quantity");
    await phone.click("emballage", ".cookbook-unit-options button");
    await phone.fill(quantity, "2");
    await phone.fill(
      ".cookbook-quantity-dialog .conversion-input input",
      "500",
    );
    await phone.click("×", ".cookbook-quantity-dialog .dialog-head button");
    await phone.text("0,5 tasse", milkRow + " .cookbook-quantity");
    assert.deepEqual(
      (await phone.api("ingredients")).find(({ id }) => id === milk.id)
        .conversionRates,
      [],
    );

    await phone.fill(name, "Basilic frais");
    await phone.click("+ Créer « Basilic frais »", options);
    const ingredientDialog = 'dialog[aria-label="Nouvel ingrédient"]';
    await fieldValue(phone, ingredientDialog + " input", "Basilic frais");
    await phone.click("Créer l’ingrédient", ingredientDialog + " button");
    const basilRow = ".grocery-items li[data-row-id]:nth-child(3) input";
    await fieldValue(phone, basilRow, "Basilic frais");
    const basil = (await phone.api("ingredients")).find(
      (item) => item.name === "Basilic frais",
    );
    assert.ok(basil);
    assert.ok(
      (await phone.api("grocery-list")).items.some(
        (item) => item.ingredientId === basil.id && item.label === basil.name,
      ),
    );

    const toothpasteInput = `[data-row-id="${toothpaste.id}"] input`;
    await phone.fill(toothpasteInput, "Dentifrice sans menthe");
    await phone.key("Enter");
    await until(
      async () =>
        (await phone.api("grocery-list")).items.some(
          (item) =>
            item.id === toothpaste.id &&
            item.label === "Dentifrice sans menthe" &&
            item.ingredientId === null,
        ),
      "Editing a free-text name should update the saved row.",
    );

    const toothpasteRow = `[data-row-id="${toothpaste.id}"]`;
    const toothpasteHandle = toothpasteRow + " .cookbook-handle";
    await phone.evaluate(
      (selector) => document.querySelector(selector).focus(),
      toothpasteHandle,
    );
    await phone.key("ArrowDown");
    await groceryOrder(phone, [
      "Lait",
      "Dentifrice sans menthe",
      "Basilic frais",
    ]);
    await until(
      () =>
        phone.evaluate(
          (selector) => document.activeElement.matches(selector),
          toothpasteHandle,
        ),
      "The reorder handle should regain focus after saving.",
    );
    await phone.key("ArrowUp");
    await groceryOrder(phone, [
      "Dentifrice sans menthe",
      "Lait",
      "Basilic frais",
    ]);
    await phone.drag(
      ".grocery-items [data-row-id]:nth-child(2) .cookbook-handle",
      ".grocery-items [data-row-id]:first-child",
      "top",
      true,
    );
    await groceryOrder(phone, [
      "Lait",
      "Dentifrice sans menthe",
      "Basilic frais",
    ]);
    await phone.drag(
      toothpasteHandle,
      ".grocery-items [data-row-id]:first-child",
      "top",
      true,
    );
    await groceryOrder(phone, [
      "Dentifrice sans menthe",
      "Lait",
      "Basilic frais",
    ]);

    await phone.evaluate(() =>
      document
        .querySelector(".grocery-heading-actions button:last-child")
        .focus(),
    );
    await phone.key("Tab");
    assert.deepEqual(
      await phone.evaluate(() => [
        document.activeElement.getAttribute("aria-label"),
        document.activeElement.matches(":focus-visible"),
      ]),
      ["Nom de l’article 1", true],
    );
    await phone.key("Tab");
    await phone.key("Tab");
    await phone.key("Enter");
    await until(
      async () =>
        !(await phone.api("grocery-list")).items.some(
          ({ id }) => id === toothpaste.id,
        ),
      "Keyboard removal should delete the saved item.",
    );

    await phone.fill(name, longName);
    await phone.key("Enter");
    const lastSavedName = ".grocery-items li:nth-last-child(2) input";
    await fieldValue(phone, lastSavedName, longName);
    for (const width of [320, 390]) {
      await phone.viewport(width);
      await assertLayout(phone, longName);
    }

    await desktop.open("/?view=shopping");
    await fieldValue(desktop, lastSavedName, longName);
    await assertLayout(desktop, longName);
    await desktop.drag(
      ".grocery-items [data-row-id]:first-child .cookbook-handle",
      ".grocery-items [data-entry]",
      "bottom",
    );
    await groceryOrder(desktop, ["Basilic frais", longName, "Lait"]);
    await phone.open("/?view=shopping");
    await groceryOrder(phone, ["Basilic frais", longName, "Lait"]);
    assert.equal(
      await desktop.evaluate(() =>
        document
          .querySelector(".grocery-page")
          .innerText.includes("Liste à partir de recettes"),
      ),
      false,
    );

    const flour = await desktop.api("ingredients", "POST", {
      id: crypto.randomUUID(),
      name: "Farine",
      defaultUnit: "g",
      packageAmount: null,
      conversionRates: [],
    });
    await desktop.open("/?view=recipe&recipe=" + recipe.id);
    await desktop.click("Modifier la recette");
    const recipeIngredient = '.cookbook-editor-list [data-entry="true"] input';
    await desktop.fill(recipeIngredient, "Fari");
    await desktop.text("Farine", ".cookbook-suggestions");
    await desktop.key("ArrowDown");
    await desktop.key("Enter");
    await fieldValue(desktop, recipeIngredient, "");
    await desktop.click("Quantité", ".cookbook-editor-list button");
    await desktop.fill(".cookbook-stepper input", "100");
    await desktop.key("Enter");
    await until(
      () =>
        desktop.evaluate(
          (selector) => document.activeElement.matches(selector),
          recipeIngredient,
        ),
      "Confirming the quantity should focus the next ingredient row.",
    );

    const recipeStep = '.cookbook-editor-steps [data-entry="true"] textarea';
    await desktop.fill(recipeStep, "Déposer la pâte");
    await fieldValue(desktop, recipeStep, "");
    assert.equal(
      await desktop.evaluate(() => document.activeElement.value),
      "Déposer la pâte",
    );
    await desktop.click("Enregistrer la recette");
    await until(async () => {
      const saved = await desktop.api("recipes/" + recipe.id);
      return (
        saved.ingredients.length === 2 &&
        saved.ingredients[1].ingredientId === flour.id &&
        saved.steps.length === 2 &&
        saved.steps[1].text === "Déposer la pâte"
      );
    }, "Saving a recipe should keep the new ingredient and step and skip both empty entry rows.");
    await compareRecipeAndGroceries(desktop, recipe.id);
  },
);

for (const [device, width] of [
  ["desktop", 1260],
  ["mobile", 390],
]) {
  test(
    `grocery paste, recipe scaling and shopping progress on ${device}`,
    { timeout: 120_000 },
    async (t) => {
      const newPage = await launchBrowser(t);
      const page = await newPage(width, device === "mobile");
      const other = await (
        await launchBrowser(t)
      )(device === "mobile" ? 1260 : 390, device !== "mobile");
      const account = testAccount("Liste " + device);
      const entry = ".grocery-items [data-entry] input";
      const options = ".grocery-items [data-entry] [role=option]";
      const dialog = ".cookbook-quantity-dialog";
      const amountInput = dialog + " input[inputmode=decimal]";
      const path = "grocery-list";

      await signUp(page, account);
      const ingredient = (name, defaultUnit) =>
        page.api("ingredients", "POST", {
          id: crypto.randomUUID(),
          name,
          defaultUnit,
          packageAmount: null,
          conversionRates: [],
        });
      const milk = await ingredient("Lait", "ml");
      const flour = await ingredient("Farine", "g");
      const salt = await ingredient("Sel", "g");
      const pepper = await ingredient("Poivre", "g");
      const paprika = await ingredient("Paprika", "g");
      const aubergines = await ingredient("Aubergines", "piece");
      const ambiguous1 = await ingredient("Cacao", "g");
      const ambiguous2 = await ingredient("Cacao", "piece");
      async function recipe(title, portions, withAubergines = false) {
        const [milkLine, flourLine, saltLine] = Array.from({ length: 3 }, () =>
          crypto.randomUUID(),
        );
        const form = {
          id: crypto.randomUUID(),
          title,
          portions,
          prepMinutes: "",
          cookMinutes: "",
          notes: "",
          favourite: false,
          ingredients: [
            {
              id: milkLine,
              ingredientId: milk.id,
              kind: "amount",
              amount: "250",
              unit: "ml",
            },
            {
              id: flourLine,
              ingredientId: flour.id,
              kind: "amount",
              amount: "1/3",
              unit: "cup",
            },
            {
              id: saltLine,
              ingredientId: salt.id,
              kind: "taste",
              amount: "",
              unit: "g",
            },
          ],
          steps: [{ id: crypto.randomUUID(), text: "Mélanger." }],
        };
        if (withAubergines) {
          form.ingredients.push({
            id: crypto.randomUUID(),
            ingredientId: aubergines.id,
            kind: "amount",
            amount: "1",
            unit: "piece",
          });
        }
        for (const spice of withAubergines ? [pepper, paprika] : [aubergines]) {
          form.ingredients.push({
            id: crypto.randomUUID(),
            ingredientId: spice.id,
            kind: "taste",
            amount: "",
            unit: spice.defaultUnit,
          });
        }
        const draft = { form, base: null };
        const saved = await page.api("draft/" + form.id, "PUT", {
          revision: 0,
          draft,
        });
        await page.api("recipes", "POST", { revision: saved.revision, draft });
        return { id: form.id, title, milkLine, flourLine, saltLine };
      }
      const first = await recipe("Moussaka maison", "4", true);
      const second = await recipe("Muffins au lait", "6");
      const pantryPath = "pantry/" + milk.id;
      const milkStock = (amount) => ({
        mode: "measured",
        quantities: [{ unit: "ml", amount }],
      });
      const stock = await page.api(pantryPath, "PUT", {
        version: null,
        stock: milkStock(300),
      });
      const settings = await page.api("preferences");
      await page.api("preferences", "PUT", {
        ...settings,
        preferences: { ...settings.preferences, subtractPantry: false },
      });
      await page.open("/?view=shopping");

      async function paste(text) {
        await fieldValue(page, entry, "");
        assert.equal(
          await page.evaluate(
            (selector, text) => {
              const input = document.querySelector(selector);
              input.focus();
              const clipboardData = new DataTransfer();
              clipboardData.setData("text/plain", text);
              return input.dispatchEvent(
                new ClipboardEvent("paste", {
                  clipboardData,
                  bubbles: true,
                  cancelable: true,
                }),
              );
            },
            entry,
            text,
          ),
          false,
        );
      }
      await paste("250 ml de lait\r\n1/2 tasse de farine\r\nDentifrice");
      await groceryOrder(page, ["Lait", "Farine", "Dentifrice"]);
      const {
        items: [milkRow, flourRow, toothpaste],
      } = await page.api(path);
      assert.deepEqual(
        [milkRow.ingredientId, milkRow.amount, milkRow.unit],
        [milk.id, 250, "ml"],
      );
      assert.deepEqual(
        [flourRow.ingredientId, flourRow.amount, flourRow.unit],
        [flour.id, 0.5, "cup"],
      );
      assert.deepEqual(
        [toothpaste.ingredientId, toothpaste.amount],
        [null, null],
      );
      const row = (item) => `[data-row-id="${item.id}"]`;

      await paste("2 g de cacao\n3 xyz de chocolat");
      await page.text("2 g de cacao", ".grocery-review");
      const {
        items: [, , , cacao, unknown],
      } = await page.api(path);
      assert.equal(cacao.ingredientId, null);
      assert.equal(cacao.amount, 2);
      assert.equal(cacao.source, "2 g de cacao");
      assert.equal(unknown.label, "3 xyz de chocolat");
      assert.equal(unknown.amount, null);
      await page.evaluate(
        (selector) => document.querySelector(selector).focus(),
        row(cacao) + " input",
      );
      await page.key("ArrowDown");
      await page.key("Enter");
      await until(async () => {
        const corrected = (await page.api(path)).items.find(
          ({ id }) => id === cacao.id,
        );
        return (
          !corrected?.source &&
          [ambiguous1.id, ambiguous2.id].includes(corrected?.ingredientId)
        );
      }, "Choosing a saved ingredient should resolve an ambiguous pasted line.");
      await page.evaluate(
        (selector) => document.querySelector(selector).click(),
        row(unknown) + " .cookbook-remove-row",
      );
      await groceryOrder(page, ["Lait", "Farine", "Dentifrice", "Cacao"]);

      assert.equal(
        await page.evaluate(() => {
          const actions = document.querySelector(".grocery-heading-actions");
          const [paste, ready] = actions.querySelectorAll("button");
          return (
            getComputedStyle(paste).borderTopStyle === "dotted" &&
            paste.getBoundingClientRect().right <=
              ready.getBoundingClientRect().left &&
            !actions.textContent.includes("Actualiser la page")
          );
        }),
        true,
      );
      const pasteDialog = 'dialog[aria-label="Coller du texte"]';
      await page.click("Coller du texte");
      await page.fill(
        pasteDialog + " textarea",
        "125 g de farine\n2 aubergines\n- MOUSSAKA MAISON",
      );
      await page.click("Ajouter à la liste", pasteDialog + " button");
      await page.click(first.title, ".grocery-recipe-toggle");
      const [importedFlour, importedAubergines, importedRecipe] = (
        await page.api(path)
      ).items.slice(-3);
      assert.equal(importedFlour.ingredientId, flour.id);
      assert.equal(importedFlour.amount, 125);
      assert.equal(importedRecipe.recipeId, first.id);
      assert.equal(importedRecipe.scale, 1);
      await page.fill(entry, "lait");
      await page.text(
        "Ingrédient",
        ".grocery-items [data-entry] [role=listbox]",
      );
      await page.fill(entry, second.title);
      await page.click(second.title + " Recette", options);
      await fieldValue(page, entry, "");
      await page.click(second.title, ".grocery-recipe-toggle");
      const { items } = await page.api(path);
      const firstRow = items.find(({ recipeId }) => recipeId === first.id);
      const secondRow = items.find(({ recipeId }) => recipeId === second.id);
      assert.equal(
        firstRow.recipe.ingredients.find(({ id }) => id === first.flourLine)
          .amount,
        1 / 3,
      );
      const lines = (item) => row(item) + " .grocery-recipe-ingredients";
      const line = (item, lineId) => row(item) + ` [data-line-id="${lineId}"]`;
      await page.text("4 portions", row(firstRow));
      await page.text("6 portions", row(secondRow));
      await page.text("0,333 tasse", lines(firstRow));
      await page.text("Au goût", lines(firstRow));

      await page.click("250 ml", line(firstRow, first.milkLine) + " button");
      await page.fill(amountInput, "500");
      await page.click("Terminé", dialog + " button");
      await page.text("8 portions", row(firstRow));
      await page.text("500 ml", lines(firstRow));
      await page.text("0,667 tasse", lines(firstRow));
      await page.text("250 ml", lines(secondRow));
      await page.text("0,333 tasse", lines(secondRow));
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );

      await page.click("250 ml", line(secondRow, second.milkLine) + " button");
      await page.click("tasse", dialog + " .cookbook-unit-options button");
      await page.fill(amountInput, "1");
      await page.click("Terminé", dialog + " button");
      await until(
        () =>
          page.evaluate(
            () => document.querySelector(".cookbook-quantity-dialog") === null,
          ),
        "A Canadian cup should be accepted as a target for milk.",
      );
      await page.text("6 portions", row(secondRow));
      await page.text("250 ml", lines(secondRow));

      const note = ".grocery-note textarea";
      const noteText = "Vérifier les fruits\nAcheter du lait";
      const modeButton = ".grocery-heading-actions .text-button";
      const noteHeight = () =>
        page.evaluate(
          (selector) =>
            document.querySelector(selector).getBoundingClientRect().height,
          note,
        );
      await fieldValue(page, note, "");
      await page.click("Liste prête", modeButton);
      await page.text("Modifier la liste", modeButton);
      assert.equal(
        await page.evaluate(() =>
          document.querySelector(".grocery-note, .grocery-note-text"),
        ),
        null,
      );
      await page.click("Modifier la liste", modeButton);
      await fieldValue(page, note, "");
      assert.ok(
        await page.evaluate(
          (note) =>
            document.querySelector(".grocery-items").getBoundingClientRect()
              .bottom <=
            document.querySelector(note).getBoundingClientRect().top,
          note,
        ),
      );
      const oneLine = await noteHeight();
      assert.equal(
        await page.evaluate(
          (selector) => document.querySelector(selector).rows,
          note,
        ),
        1,
      );
      assert.ok(oneLine <= 50);
      await page.fill(
        note,
        "Vérifier les fruits et les légumes frais avant de partir. "
          .repeat(28)
          .trim(),
      );
      await until(
        async () => (await noteHeight()) > oneLine,
        "The note should grow when text wraps.",
      );
      await page.fill(note, "Fruits");
      await until(
        async () => (await noteHeight()) === oneLine,
        "The note should shrink when text is removed.",
      );
      await page.fill(note, noteText);
      await until(
        async () => (await noteHeight()) > oneLine,
        "A line break should grow the note.",
      );
      await page.click("Enregistrer", ".grocery-note button");
      await fieldValue(page, note, noteText);

      const toggle = ".grocery-deductions";
      const tasteSection = ".grocery-taste";
      const tasteSummary = tasteSection + " summary";
      const shoppingRow = (key) => `[data-shopping-key="${key}"]`;
      const milkKey = `${milk.id}:ml`;
      const milkPurchase = shoppingRow(milkKey);
      const auberginesCount = shoppingRow(`${aubergines.id}:piece`);
      const auberginesWeight = shoppingRow(`${aubergines.id}:g`);
      const toothpastePurchase = shoppingRow(toothpaste.id);
      const fullMilk = (1000).toLocaleString("fr-CA") + " ml";
      const rowStyle = (selector, ready) =>
        page.evaluate(
          (selector, ready) => {
            const row = document.querySelector(selector);
            const name = row.querySelector(
              ready ? ".grocery-check-name" : "input",
            );
            const amount = row.querySelector(
              ready ? ".grocery-check-amount" : ".cookbook-quantity",
            );
            const font = (element) => {
              const { fontFamily, fontSize, fontWeight } =
                getComputedStyle(element);
              return [fontFamily, fontSize, fontWeight];
            };
            const { minHeight, borderBottom } = getComputedStyle(row);
            return [font(name), font(amount), minHeight, borderBottom];
          },
          selector,
          ready,
        );
      const editStyle = await rowStyle(row(importedAubergines), false);
      await page.click("Liste prête", modeButton);
      await page.text("Modifier la liste", modeButton);
      await page.text("Aubergines", auberginesCount);
      await page.text("4 unités", auberginesCount);
      await page.text("+ au goût", auberginesCount + " .grocery-taste-note");
      await page.text(
        "Dentifrice",
        ".grocery-items[aria-label] " + toothpastePurchase,
      );
      await page.text("Au goût (3)", tasteSummary);
      const footerProgress = ".grocery-footer-status [role=status]";
      const purchaseCount = await page.evaluate(
        () =>
          document.querySelectorAll(".grocery-items input[type=checkbox]")
            .length,
      );
      await page.text(
        "Liste prête pour les achats",
        ".grocery-footer-status strong",
      );
      await page.text(`0 article coché sur ${purchaseCount}`, footerProgress);
      assert.equal(
        await page.evaluate(
          (selector) => document.querySelector(selector).open,
          tasteSection,
        ),
        false,
      );
      assert.deepEqual(
        await page.evaluate(
          (toggle, purchase, tasteSection) => {
            const pantry = document.querySelector(toggle);
            const row = document.querySelector(purchase);
            const list = row.closest("ol");
            const bounds = pantry.getBoundingClientRect();
            const listBounds = list.getBoundingClientRect();
            const note = document
              .querySelector(".grocery-note-text")
              .getBoundingClientRect();
            const heading = document
              .querySelector(".grocery-heading")
              .getBoundingClientRect();
            const footer = pantry.closest(".grocery-footer");
            const status = footer
              .querySelector(".grocery-footer-status")
              .getBoundingClientRect();
            const finish = footer
              .querySelector(".filled-button")
              .getBoundingClientRect();
            const rowBounds = row.getBoundingClientRect();
            const checkbox = row.querySelector("input").getBoundingClientRect();
            const divider = getComputedStyle(row, "::after");
            const dividerX =
              rowBounds.left + parseFloat(divider.insetInlineStart);
            const taste = document.querySelector(tasteSection);
            return {
              header: Array.from(
                document.querySelectorAll(".grocery-heading button"),
                (button) => button.textContent.trim(),
              ),
              noteBetween:
                heading.bottom <= note.top && note.bottom <= listBounds.top,
              floating: getComputedStyle(footer).position === "fixed",
              actions:
                (status.right <= bounds.left || status.bottom <= bounds.top) &&
                bounds.right <= finish.left &&
                finish.right <= innerWidth,
              centered:
                Math.abs(
                  (checkbox.left + checkbox.right) / 2 -
                    (rowBounds.left + dividerX) / 2,
                ) <= 1,
              divider:
                divider.borderInlineStartStyle === "solid" &&
                divider.insetBlockStart === "0px" &&
                divider.insetBlockEnd === "0px",
              below: listBounds.bottom <= taste.getBoundingClientRect().top,
              mixedIsSeparate: [
                ...taste.querySelectorAll(".grocery-check-name"),
              ].some((name) => name.textContent === "Aubergines"),
            };
          },
          toggle,
          auberginesCount,
          tasteSection,
        ),
        {
          header: ["Modifier la liste"],
          noteBetween: true,
          floating: true,
          actions: true,
          centered: true,
          divider: true,
          below: true,
          mixedIsSeparate: false,
        },
      );
      assert.deepEqual(await rowStyle(auberginesCount, true), editStyle);
      assert.equal(
        await page.evaluate(
          () =>
            document.querySelectorAll(
              ".grocery-items [data-recipe-row], .grocery-items li ul, .grocery-items .grocery-recipe-toggle",
            ).length,
        ),
        0,
      );
      assert.equal(
        await page.evaluate(
          () =>
            [
              ...document.querySelectorAll(
                ".grocery-items .grocery-check-name",
              ),
            ].filter((entry) => entry.textContent === "Aubergines").length,
        ),
        1,
      );
      await page.text(fullMilk, milkPurchase);
      await page.evaluate(() => {
        const fetchRequest = window.fetch;
        window.shoppingRequests = [];
        window.fetch = (...args) => {
          window.shoppingRequests.push(String(args[0]));
          return fetchRequest(...args);
        };
      });
      await setCheck(page, toothpastePurchase, true);
      await page.text(`1 article coché sur ${purchaseCount}`, footerProgress);
      const milkCheckbox = milkPurchase + " input";
      const milkChecked = () =>
        page.evaluate(
          (selector) => document.querySelector(selector).checked,
          milkCheckbox,
        );
      for (const checked of [true, false]) {
        await setCheck(page, milkPurchase, checked);
        assert.equal(await milkChecked(), checked);
      }
      await setCheck(page, milkPurchase, true);
      await page.text(`2 articles cochés sur ${purchaseCount}`, footerProgress);
      const pantrySwitch = () =>
        page.evaluate((selector) => {
          const button = document.querySelector(selector);
          const track = button.querySelector(".grocery-deductions-track");
          const { backgroundColor, borderTopStyle } = getComputedStyle(track);
          const trackBounds = track.getBoundingClientRect();
          const thumb = track
            .querySelector(".grocery-deductions-thumb")
            .getBoundingClientRect();
          return {
            backgroundColor,
            borderTopStyle,
            thumbAtEnd:
              thumb.left + thumb.right > trackBounds.left + trackBounds.right,
            pressed: button.getAttribute("aria-pressed"),
          };
        }, toggle);
      const offSwitch = await pantrySwitch();
      assert.equal(offSwitch.thumbAtEnd, false);
      assert.equal(offSwitch.pressed, "false");
      assert.equal(offSwitch.backgroundColor, "rgba(0, 0, 0, 0)");
      assert.equal(offSwitch.borderTopStyle, "solid");
      await setDeductions(page, true);
      const onSwitch = await pantrySwitch();
      assert.equal(onSwitch.thumbAtEnd, true);
      assert.notEqual(onSwitch.backgroundColor, offSwitch.backgroundColor);
      await page.text("700 ml", milkPurchase + " strong");
      await page.text(fullMilk, milkPurchase + " s");
      assert.equal(
        await page.evaluate(
          (selector) =>
            document.querySelector(selector).innerText.includes("à acheter"),
          milkPurchase,
        ),
        false,
      );
      assert.match(
        await page.accessibleName(milkPurchase + " input"),
        /Quantité requise\s+1\s?000 ml\s+700 ml/,
      );
      assert.equal(await milkChecked(), false);
      await page.text(`1 article coché sur ${purchaseCount}`, footerProgress);
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await setCheck(page, milkPurchase, true);
      await setDeductions(page, false);
      await page.text(fullMilk, milkPurchase);
      assert.equal(
        await page.evaluate(
          (selector) => document.querySelector(selector + " s"),
          milkPurchase,
        ),
        null,
      );
      assert.equal(await milkChecked(), false);
      await setDeductions(page, true);
      assert.deepEqual(await page.evaluate(() => window.shoppingRequests), []);
      assert.equal("checked" in (await page.api(path)), false);
      await page.click("Modifier la liste", modeButton);
      await fieldValue(page, note, noteText);
      await page.click(
        "2 unités",
        row(importedAubergines) + " .cookbook-quantity",
      );
      await page.click("g", dialog + " .cookbook-unit-options button");
      await page.fill(amountInput, "400");
      await page.click("Terminé", dialog + " button");
      await page.text("400 g", row(importedAubergines));

      const handle = row(secondRow) + " .cookbook-handle";
      const ordered = [
        milkRow.id,
        flourRow.id,
        toothpaste.id,
        cacao.id,
        importedFlour.id,
        importedAubergines.id,
        secondRow.id,
        firstRow.id,
      ];
      assert.deepEqual(
        (await page.api(path)).items.map(({ id }) => id),
        [...ordered.slice(0, -2), firstRow.id, secondRow.id],
      );
      assert.ok(
        await page.evaluate((selector) => {
          const control = document.querySelector(selector);
          control.focus();
          return document.activeElement === control;
        }, handle),
      );
      await page.key("ArrowUp");
      await until(async () => {
        assert.deepEqual(
          (await page.api(path)).items.map(({ id }) => id),
          ordered,
        );
        return true;
      }, "The expanded recipe should reorder as one row.");
      await page.click("Liste prête", modeButton);
      await page.text("400 g", auberginesWeight);
      await page.text("2 unités", auberginesCount);
      await until(
        () =>
          page.evaluate((selector) => {
            const button = document.querySelector(
              selector + " button[aria-haspopup=dialog]",
            );
            if (!button || button.disabled) return false;
            button.click();
            return true;
          }, auberginesCount),
        "The separate aubergine quantity should offer its conversion editor.",
      );
      const conversionDialog = 'dialog[aria-label="Conversion · Aubergines"]';
      await page.text("1 unité en g", conversionDialog);
      await page.fill(conversionDialog + " input", "200");
      await page.click(
        "Enregistrer la conversion",
        conversionDialog + " button",
      );
      await page.text("800 g", auberginesWeight);
      await page.text("+ au goût", auberginesWeight + " .grocery-taste-note");
      assert.equal(
        await page.evaluate(
          (selector) => !!document.querySelector(selector),
          auberginesCount,
        ),
        false,
      );
      await setCheck(page, toothpastePurchase, true);

      async function setDeductions(browser, pressed) {
        await browser.click("Déduire les provisions", toggle);
        await waitForDeductions(browser, pressed);
      }

      async function waitForDeductions(browser, pressed) {
        await until(
          () =>
            browser.evaluate(
              (selector, pressed) => {
                const button = document.querySelector(selector);
                return (
                  button &&
                  !button.disabled &&
                  button.getAttribute("aria-pressed") === String(pressed)
                );
              },
              toggle,
              pressed,
            ),
          "The saved pantry preference should be reflected in aria-pressed.",
        );
      }

      async function expandTaste(browser) {
        await browser.text("Au goût (3)", tasteSummary);
        assert.equal(
          await browser.evaluate(
            (selector) => document.querySelector(selector).open,
            tasteSection,
          ),
          false,
        );
        await browser.click("Au goût (3)", tasteSummary);
        await browser.text("Sel", tasteSection);
        await browser.text("Poivre", tasteSection);
        await browser.text("Paprika", tasteSection);
        const { main, taste } = await browser.evaluate(
          (mainSelector, tasteSelector) => {
            const rowLayout = (row) => {
              const checkbox = row.querySelector('input[type="checkbox"]');
              const name = row.querySelector(".grocery-check-name");
              const divider = getComputedStyle(row, "::after");
              const { left, right } = checkbox.getBoundingClientRect();
              const { fontFamily, fontSize, fontWeight } =
                getComputedStyle(name);
              return {
                checkboxCenter: (left + right) / 2,
                nameStart: name.getBoundingClientRect().left,
                dividerStart: divider.insetInlineStart,
                dividerBorder: divider.borderInlineStart,
                rowBorder: getComputedStyle(row).borderBlockEnd,
                font: [fontFamily, fontSize, fontWeight],
              };
            };
            return {
              main: rowLayout(document.querySelector(mainSelector)),
              taste: Array.from(
                document.querySelectorAll(tasteSelector + " ol > li"),
                rowLayout,
              ),
            };
          },
          auberginesWeight,
          tasteSection,
        );
        assert.equal(taste.length, 3);
        for (const row of taste) {
          assert.deepEqual(row, main);
        }
      }

      async function setCheck(browser, selector, checked) {
        await until(
          () =>
            browser.evaluate(
              (selector, desired) => {
                const input = document.querySelector(
                  selector + " input[type=checkbox]",
                );
                if (
                  !input ||
                  input.matches(':disabled, [aria-disabled="true"]')
                )
                  return false;
                if (input.checked !== desired) input.click();
                return true;
              },
              selector,
              checked,
            ),
          "Shopping checkbox unavailable.",
        );
        await until(
          () =>
            browser.evaluate(
              (selector, desired) => {
                const input = document.querySelector(
                  selector + " input[type=checkbox]",
                );
                return (
                  input &&
                  !input.matches(':disabled, [aria-disabled="true"]') &&
                  input.checked === desired
                );
              },
              selector,
              checked,
            ),
          "Shopping checkbox did not save.",
        );
      }
      const saltKey = `${salt.id}:taste`;
      const saltPurchase = shoppingRow(saltKey);
      const flourKey = `${flour.id}:g`;
      await expandTaste(page);
      for (const purchase of [
        milkPurchase,
        shoppingRow(`${flour.id}:cup`),
        shoppingRow(flourKey),
        saltPurchase,
        auberginesWeight,
      ])
        await setCheck(page, purchase, true);
      await page.click("Modifier la liste", modeButton);
      await page.click("8 portions", row(firstRow) + " button");
      await page.fill(amountInput, "12");
      await page.click("Terminé", dialog + " button");
      await page.text("750 ml", lines(firstRow));
      await page.text("1 tasse", lines(firstRow));
      await page.click("Liste prête", modeButton);
      await page.text("Modifier la liste", ".grocery-heading");
      const retained = [toothpaste.id, flourKey, saltKey].sort();
      const checked = (browser) =>
        browser.evaluate(() =>
          Array.from(
            document.querySelectorAll(".grocery-items input:checked"),
            (input) => input.closest("[data-shopping-key]").dataset.shoppingKey,
          ).sort(),
        );
      const shopping = await page.api(path);
      assert.deepEqual(await checked(page), retained);

      await page.open("/?view=shopping");
      await page.text("950 ml", milkPurchase);
      assert.equal((await pantrySwitch()).pressed, "true");
      await expandTaste(page);
      assert.deepEqual(await checked(page), retained);
      assert.equal(
        await page.evaluate(
          (selector) => document.querySelector(selector + " input").checked,
          saltPurchase,
        ),
        true,
      );
      assert.equal(
        await page.evaluate(
          () => document.querySelector(".grocery-note-text").textContent,
        ),
        noteText,
      );
      assert.equal(
        await page.evaluate(() =>
          document.querySelector(".grocery-note textarea"),
        ),
        null,
      );
      assert.deepEqual(await page.api(path), shopping);
      assert.deepEqual(
        shopping.items.map(({ id }) => id),
        ordered,
      );
      assert.deepEqual(
        shopping.items
          .filter(({ recipeId }) => recipeId)
          .map(({ scale }) => scale),
        [1, 3],
      );
      assert.equal(shopping.state, "READY");
      assert.equal(
        await page.evaluate(() =>
          document.querySelector(".grocery-items [data-entry]"),
        ),
        null,
      );

      await other.open("/#connexion");
      await other.fill('[name="email"]', account.email);
      await other.fill('[name="password"]', password);
      await other.click("Se connecter");
      await openGroceries(other);
      await waitForDeductions(other, false);
      assert.deepEqual(await checked(other), []);
      await setCheck(other, toothpastePurchase, true);
      await other.open("/?view=shopping");
      await waitForDeductions(other, false);
      assert.deepEqual(await checked(other), [toothpaste.id]);
      assert.deepEqual(await checked(page), retained);

      await setCheck(page, milkPurchase, true);
      await other.api(pantryPath, "PUT", {
        version: stock.version,
        stock: milkStock(400),
      });
      const returnToShopping = (browser) =>
        browser.evaluate(() => window.dispatchEvent(new Event("focus")));
      await returnToShopping(page);
      await page.text("850 ml", milkPurchase);
      assert.deepEqual(await checked(page), retained);

      await page.click("Modifier la liste", modeButton);
      await fieldValue(page, note, noteText);
      const edit = await page.api(path);
      const extraItems = Array.from({ length: 45 }, (_, i) => ({
        id: crypto.randomUUID(),
        label: "Article " + (i + 1),
        ingredientId: null,
        amount: null,
        unit: "piece",
      }));
      await page.api(path, "POST", {
        version: edit.version,
        items: extraItems,
      });
      await page.open("/?view=shopping");
      await page.click("Liste prête", modeButton);
      await waitForDeductions(page, true);
      await returnToShopping(other);
      await other.text("Article 45", shoppingRow(extraItems.at(-1).id));
      await waitForDeductions(other, false);
      await setCheck(other, toothpastePurchase, true);
      await setCheck(page, toothpastePurchase, true);

      if (device === "mobile") await page.viewport(320);
      assert.ok(
        await page.evaluate(
          (selector) => {
            const footer = document.querySelector(".grocery-footer");
            const row = document.querySelector(selector);
            const start = footer.getBoundingClientRect();
            const overflows = document.documentElement.scrollWidth > innerWidth;
            window.scrollTo(0, document.documentElement.scrollHeight);
            const end = footer.getBoundingClientRect();
            const last = row.getBoundingClientRect();
            const button = footer
              .querySelector(".filled-button")
              .getBoundingClientRect();
            const toggle = footer
              .querySelector(".grocery-deductions")
              .getBoundingClientRect();
            return (
              !overflows &&
              scrollY > 0 &&
              start.top === end.top &&
              last.top >= 0 &&
              last.bottom < end.top &&
              end.left >= 0 &&
              end.right <= innerWidth &&
              end.bottom <= innerHeight &&
              toggle.right <= button.left &&
              toggle.left >= end.left &&
              button.right <= end.right
            );
          },
          shoppingRow(extraItems.at(-1).id),
        ),
      );

      const footerButton = ".grocery-footer .filled-button";
      const finishDialog = 'dialog[aria-label="Terminer les achats ?"]';
      const confirm = finishDialog + " .filled-button";
      const openFinish = (browser) =>
        browser.click("Terminer les achats", footerButton);
      const beforeFinish = await page.api(path);
      await page.evaluate(() => {
        const fetchRequest = window.fetch;
        window.finishRequests = 0;
        window.fetch = (...args) => {
          if (
            args[0] === "/api/grocery-list/finish" &&
            ++window.finishRequests === 1
          )
            return Promise.reject(new TypeError("Test hors connexion"));
          return fetchRequest(...args);
        };
      });
      await openFinish(page);
      await page.text(
        "Les cases seront décochées. Votre liste et votre note seront conservées pour la prochaine fois.",
        finishDialog,
      );
      await page.click("Annuler", finishDialog + " button");
      assert.equal(await page.evaluate(() => window.finishRequests), 0);
      assert.deepEqual(await page.api(path), beforeFinish);

      await openFinish(page);
      await page.click("Terminer les achats", confirm);
      await page.text(
        "Impossible de joindre Cookd pour le moment.",
        finishDialog,
      );
      assert.deepEqual(await checked(page), retained);
      assert.deepEqual(await page.api(path), beforeFinish);
      await page.click("Réessayer", confirm);
      await fieldValue(page, note, noteText);
      assert.equal(await page.evaluate(() => window.finishRequests), 2);
      const finished = await page.api(path);
      assert.notEqual(finished.shoppingRunId, beforeFinish.shoppingRunId);
      assert.deepEqual(finished.items, beforeFinish.items);
      assert.equal(finished.note, beforeFinish.note);
      await returnToShopping(other);
      await fieldValue(other, note, noteText);
      assert.deepEqual(await other.api(path), finished);

      await page.click("Liste prête", modeButton);
      await waitForDeductions(page, true);
      await returnToShopping(other);
      await waitForDeductions(other, false);
      assert.deepEqual(await checked(page), []);
      assert.deepEqual(await checked(other), []);

      await openFinish(other);
      await openFinish(page);
      await page.click("Terminer les achats", confirm);
      await fieldValue(page, note, noteText);
      await page.click("Liste prête", modeButton);
      await waitForDeductions(page, true);
      const next = await page.api(path);
      await other.click("Terminer les achats", confirm);
      await other.text(
        "La dernière version est affichée.",
        ".grocery-page .notice",
      );
      await waitForDeductions(other, false);
      assert.equal(
        await other.evaluate(
          (selector) => document.querySelector(selector),
          finishDialog,
        ),
        null,
      );
      assert.deepEqual(await other.api(path), next);
      await openFinish(other);
      await other.click("Terminer les achats", confirm);
      await fieldValue(other, note, noteText);
      assert.deepEqual((await other.api(path)).items, beforeFinish.items);
    },
  );
}
