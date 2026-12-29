import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const origin = "http://127.0.0.1:4217";
const mailpit = "http://127.0.0.1:54324";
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

  return async function newPage(width) {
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
        mobile: false,
      });
    await call("Page.enable");
    await viewport(width);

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

async function signUp(page, account) {
  await page.open();
  await page.click("Créer un compte");
  await page.fill('[name="displayName"]', account.name);
  await page.fill('[name="email"]', account.email);
  await page.fill('[name="password"]', password);
  await page.click("Créer un compte");
  await page.text("Consultez votre boîte de réception", "[role=status]");

  const confirmation = await until(async () => {
    const { messages } = await fetch(mailpit + "/api/v1/messages").then(
      (response) => response.json(),
    );
    const match = messages.find(
      (message) =>
        message.Subject === "Confirmez votre adresse courriel Cookd" &&
        message.To.some(({ Address }) => Address === account.email),
    );
    if (!match) return;
    const { HTML } = await fetch(mailpit + "/api/v1/message/" + match.ID).then(
      (response) => response.json(),
    );
    return [...HTML.matchAll(/href="([^"]+)"/g)]
      .map((match) => match[1])
      .find((url) => url.startsWith(origin + "/#confirmation="));
  }, "Mailpit did not receive a local Cookd confirmation link.");

  await page.open(confirmation);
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
    const initialDraft = await desktop.api("draft");
    const storedDraft = await desktop.api("draft", "PUT", {
      revision: initialDraft.revision,
      draft,
    });
    await desktop.api("recipes", "POST", {
      revision: storedDraft.revision,
      draft,
    });
    await desktop.api("pantry/" + milk.id, "PUT", {
      version: null,
      stock: { mode: "measured", quantities: [{ unit: "ml", amount: 50 }] },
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

    await phone.open();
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
      items: [],
      note: "",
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
      document.querySelector(".grocery-heading button").focus(),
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

    await desktop.click("Actualiser la page", ".grocery-heading .text-button");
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
    await desktop.click("Liste à partir de recettes", "summary");
    await until(
      () =>
        desktop.evaluate((id) => {
          const select = document.querySelector(".plan-grid select");
          if (
            !select ||
            !Array.from(select.options).some((option) => option.value === id)
          )
            return false;
          select.value = id;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          return true;
        }, recipe.id),
      "The saved recipe should be available for the generated list.",
    );
    await desktop.click("Ajouter à la liste d’épicerie", ".plan-grid button");
    await desktop.text("200 ml", ".shopping-row");
    const [stock] = await phone.api("pantry");
    await phone.api("pantry/" + milk.id, "PUT", {
      version: stock.version,
      stock: { mode: "measured", quantities: [{ unit: "ml", amount: 25 }] },
    });
    await desktop.click("Actualiser la page", ".grocery-heading .text-button");
    await desktop.text("225 ml", ".shopping-row");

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
