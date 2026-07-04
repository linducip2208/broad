const { query } = require("../database/dbpromise");
const {
  getCurrentTimestampInTimeZone,
  saveMessageToConversation,
  makeRequestBeta,
  sendEmailBeta,
  executeMySQLQuery,
} = require("../functions/function");
const { setQrMsgObj, sendMetaMsg } = require("../helper/socket/function");
const fetch = require("node-fetch");
const { google } = require("googleapis");
const { aiTransferHandler } = require("./useAITransferHandler");
const FormData = require("form-data");
const {} = require("../helper/addon/telegram/processTelegramInbox");
const logger = require("../utils/logger");
const googleServices = require("../automation/googleServices");

async function processGoogleService({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const config = node.data;

    const resolved = replaceJsonWithVarsNew(config, variablesObj);

    let serviceResult = null;
    const credUrl = resolved.authUrl;

    if (!credUrl) {
      logger.error("GOOGLE_SERVICE: No credentials URL");
      return { moveToNextNode: node?.data?.moveToNextNode || false };
    }

    // ── Run the correct service ───────────────────────────────────────────
    switch (resolved.service) {
      case "sheets_append":
        serviceResult = await googleServices.sheetsAppend({
          credentialsUrl: credUrl,
          spreadsheetId: resolved.spreadsheetId,
          sheetName: resolved.sheetName || "Sheet1",
          rowData: resolved.jsonData || {},
        });
        break;

      case "sheets_read":
        serviceResult = await googleServices.sheetsRead({
          credentialsUrl: credUrl,
          spreadsheetId: resolved.spreadsheetId,
          sheetName: resolved.sheetName || "Sheet1",
          range: resolved.range,
        });
        break;

      case "sheets_update":
        serviceResult = await googleServices.sheetsUpdate({
          credentialsUrl: credUrl,
          spreadsheetId: resolved.spreadsheetId,
          sheetName: resolved.sheetName || "Sheet1",
          range: resolved.range,
          values: resolved.values || [],
        });
        break;

      case "calendar_create_event":
        serviceResult = await googleServices.calendarCreateEvent({
          credentialsUrl: credUrl,
          calendarId: resolved.calendarId || "primary",
          summary: resolved.eventSummary,
          description: resolved.eventDescription,
          startDateTime: resolved.startDateTime,
          endDateTime: resolved.endDateTime,
          timeZone: resolved.timeZone || "UTC",
          attendees: resolved.attendees
            ? resolved.attendees
                .split(",")
                .map((e) => e.trim())
                .filter(Boolean)
            : [],
        });
        break;

      case "calendar_list_events":
        serviceResult = await googleServices.calendarListEvents({
          credentialsUrl: credUrl,
          calendarId: resolved.calendarId || "primary",
          timeMin: resolved.timeMin,
          timeMax: resolved.timeMax,
          maxResults: parseInt(resolved.maxResults) || 10,
        });
        break;

      case "calendar_delete_event":
        serviceResult = await googleServices.calendarDeleteEvent({
          credentialsUrl: credUrl,
          calendarId: resolved.calendarId || "primary",
          eventId: resolved.eventId,
        });
        break;

      case "calendar_get_event":
        serviceResult = await googleServices.calendarGetEvent({
          credentialsUrl: credUrl,
          calendarId: resolved.calendarId || "primary",
          eventId: resolved.eventId,
        });
        break;

      case "drive_list_files":
        serviceResult = await googleServices.driveListFiles({
          credentialsUrl: credUrl,
          folderId: resolved.folderId,
          mimeType: resolved.mimeTypeFilter,
          maxResults: parseInt(resolved.maxResults) || 20,
        });
        break;

      case "drive_create_folder":
        serviceResult = await googleServices.driveCreateFolder({
          credentialsUrl: credUrl,
          folderName: resolved.folderName,
          parentFolderId: resolved.parentFolderId,
        });
        break;

      case "drive_upload_file":
        serviceResult = await googleServices.driveUploadFile({
          credentialsUrl: credUrl,
          fileName: resolved.fileName,
          fileUrl: resolved.fileUrl,
          mimeType: resolved.mimeType,
          folderId: resolved.folderId,
        });
        break;

      case "docs_create":
        serviceResult = await googleServices.docsCreateDocument({
          credentialsUrl: credUrl,
          title: resolved.docTitle,
          content: resolved.docContent,
        });
        break;

      case "docs_append":
        serviceResult = await googleServices.docsAppendText({
          credentialsUrl: credUrl,
          documentId: resolved.documentId,
          text: resolved.docContent,
        });
        break;

      case "docs_read":
        serviceResult = await googleServices.docsReadDocument({
          credentialsUrl: credUrl,
          documentId: resolved.documentId,
        });
        break;

      default:
        logger.error(`GOOGLE_SERVICE: Unknown service: ${resolved.service}`);
        break;
    }

    // ── Map variables ─────────────────────────────────────────────────────
    let allVars = flowSession?.data?.variables || {};

    if (serviceResult?.success) {
      const oldVars = flowSession?.data?.variables || {};

      // ── Step 1: read the "Save to variable" field from the node UI
      const outputVariable =
        resolved.outputVariable || node?.data?.outputVariable;

      const autoVars = {};

      if (outputVariable) {
        // Strip the success flag, keep everything else
        const resultWithoutSuccess = { ...serviceResult };
        delete resultWithoutSuccess.success;

        const keys = Object.keys(resultWithoutSuccess);

        if (keys.length === 1) {
          // Single key result → unwrap directly
          // e.g. { files: [...] }  → variables.files = [...]
          // e.g. { data: [...] }   → variables.myVar = [...]
          autoVars[outputVariable] = resultWithoutSuccess[keys[0]];
        } else {
          // Multi key result → save whole object
          // e.g. { eventId, eventLink, eventData } → variables.myVar = { eventId, ... }
          autoVars[outputVariable] = resultWithoutSuccess;
        }
      }

      // ── Step 2: also auto-spread every top-level key from serviceResult
      //    so {{{files}}}, {{{events}}}, {{{eventId}}} etc. always work
      //    even if user didn't set outputVariable
      Object.entries(serviceResult).forEach(([key, val]) => {
        if (key === "success") return;
        autoVars[key] = val;
      });

      // ── Step 3: support explicit body.xxx mappings in node.data.variables
      //    (same as processMakeRequest — for power users)
      const varFromService = mapVariablesToResponse(
        node?.data?.variables || [],
        { body: serviceResult, status: 200, ok: true },
      );

      // Merge: existing → auto → explicit (explicit always wins)
      allVars = { ...oldVars, ...autoVars, ...varFromService };

      // logger.log(
      //   `GOOGLE_SERVICE: saved vars → [${Object.keys(autoVars).join(", ")}]`,
      // );
    }

    // ── Advance node + save — identical to processMakeRequest ─────────────
    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};
    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    const newData = {
      ...(flowSession?.data || {}),
      node: n,
      variables: allVars,
    };

    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.error("❌ Error in processGoogleService:", err);
    return {};
  }
}

// ── SSRF protection ──────────────────────────────────────────────────────────
const ALLOWED_HOSTS = (() => {
  try {
    return [new URL(process.env.BACKURI).hostname];
  } catch {
    return [];
  }
})();

function isAllowedUrl(urlString) {
  try {
    const { hostname } = new URL(urlString);
    return ALLOWED_HOSTS.includes(hostname);
  } catch {
    return false;
  }
}

// Add this new function for sending media messages (to avoid rate limits)
async function sendMetaMsgWithMediaUpload({ uid, to, msgObj }) {
  try {
    const [api] = await query(`SELECT * FROM meta_api WHERE uid = ?`, [uid]);
    if (!api || !api?.access_token || !api?.business_phone_number_id) {
      return { success: false, msg: "Please add your meta API keys" };
    }

    function formatNumber(number) {
      return number?.replace("+", "");
    }

    const waToken = api?.access_token;
    const waNumId = api?.business_phone_number_id;

    let finalMsgObj = { ...msgObj };

    // ✅ Upload media to Meta first (to avoid rate limits)
    const mediaTypes = ["image", "video", "document", "audio"];
    if (mediaTypes.includes(msgObj.type)) {
      const mediaKey = msgObj.type;
      const mediaUrl = msgObj[mediaKey]?.link;

      if (mediaUrl) {
        try {
          // Step 1: Download media from your server
          if (!isAllowedUrl(mediaUrl)) {
            logger.error(
              "SSRF blocked in sendMetaMsgWithMediaUpload:",
              mediaUrl,
            );
            await new Promise((resolve) => setTimeout(resolve, 3000));
            // skip upload, continue to send with original link
          } else {
            const mediaResponse = await fetch(mediaUrl);
            if (!mediaResponse.ok) {
              throw new Error(
                `Failed to download media: ${mediaResponse.statusText}`,
              );
            }

            const mediaBuffer = await mediaResponse.buffer();
            const contentType =
              mediaResponse.headers.get("content-type") ||
              "application/octet-stream";

            // Step 2: Upload to Meta
            const form = new FormData();

            // Determine filename based on type
            let filename = "media_file";
            if (msgObj.type === "image") filename = "image.jpg";
            else if (msgObj.type === "video") filename = "video.mp4";
            else if (msgObj.type === "audio") filename = "audio.mp3";
            else if (msgObj.type === "document")
              filename = msgObj[mediaKey]?.filename || "document.pdf";

            form.append("file", mediaBuffer, {
              contentType: contentType,
              filename: filename,
            });
            form.append("messaging_product", "whatsapp");

            const uploadResponse = await fetch(
              `https://graph.facebook.com/v17.0/${waNumId}/media`,
              {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${waToken}`,
                  ...form.getHeaders(),
                },
                body: form,
              },
            );

            const uploadResult = await uploadResponse.json();

            if (uploadResult.id) {
              // Replace link with Meta media ID
              finalMsgObj[mediaKey] = {
                id: uploadResult.id,
              };

              // Keep caption if exists
              if (msgObj[mediaKey]?.caption) {
                finalMsgObj[mediaKey].caption = msgObj[mediaKey].caption;
              }

              // Keep filename for documents
              if (msgObj.type === "document" && msgObj[mediaKey]?.filename) {
                finalMsgObj[mediaKey].filename = msgObj[mediaKey].filename;
              }
            } else {
              logger.error("❌ Meta media upload failed:", uploadResult);
              await new Promise((resolve) => setTimeout(resolve, 3000));
            }
          }
        } catch (uploadError) {
          logger.error("Error uploading media to Meta:", uploadError);
          await new Promise((resolve) => setTimeout(resolve, 3000));
        }
      }
    }

    // Special handling for audio
    if (finalMsgObj?.type === "audio" && finalMsgObj?.audio?.link) {
      finalMsgObj = {
        type: finalMsgObj?.type,
        audio: {
          link: finalMsgObj?.audio?.link,
        },
      };
    }

    const url = `https://graph.facebook.com/v17.0/${waNumId}/messages`;

    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: formatNumber(to),
      ...finalMsgObj,
    };

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${waToken}`,
      },
      body: JSON.stringify(payload),
    });

    const data = await response.json();

    if (data?.error) {
      return { success: false, msg: data?.error?.message };
    }

    if (data?.messages[0]?.id) {
      const metaMsgId = data?.messages[0]?.id;
      return { success: true, id: metaMsgId };
    } else {
      return { success: false, msg: JSON.stringify(data) };
    }
  } catch (err) {
    logger.error("Error in sendMetaMsgWithMediaUpload:", err);
    return { success: false, msg: err?.toString() };
  }
}

const replaceJsonWithVarsNew = (data, variables) => {
  // Recursively handle different types of values (string, object, array)
  const processValue = (val, variables) => {
    if (typeof val === "string") {
      // If the value is a string, check if it contains a placeholder
      const regex = /{{{(.*?)}}}/g;
      return val.replace(regex, (match, key) => {
        // Extract the key and try to get the corresponding value from the variables object
        let keys = key.split(".");
        let resolvedValue = variables;
        for (const k of keys) {
          resolvedValue = resolvedValue ? resolvedValue[k] : undefined;
        }
        return resolvedValue !== undefined ? resolvedValue : match; // If not found, keep the original value
      });
    }

    if (Array.isArray(val)) {
      return val.map((item) => processValue(item, variables));
    }

    if (typeof val === "object" && val !== null) {
      const result = {};
      for (const key in val) {
        result[key] = processValue(val[key], variables);
      }
      return result;
    }

    return val; // Return the value if it's not a string, array, or object
  };

  return processValue(data, variables);
};

async function pushNewKeyInData({ key, pushObj, flowSession }) {
  try {
    // Fetch only needed column
    const [oldData] = await query(
      `SELECT data FROM flow_session WHERE id = ? LIMIT 1`,
      [flowSession?.id],
    );

    if (!oldData) {
      logger.log("No data found for the provided flowSession ID.");
      return;
    }

    const oldDataObj = JSON.parse(oldData.data || "{}");

    if (!oldDataObj[key]) {
      oldDataObj[key] = {};
    }

    oldDataObj[key] = {
      ...oldDataObj[key],
      ...pushObj,
    };

    await query(
      `UPDATE flow_session 
       SET data = ? 
       WHERE id = ?
       LIMIT 1`,
      [JSON.stringify(oldDataObj), flowSession?.id],
    );
  } catch (err) {
    logger.log("Error during updating flow_session data:", err);
  }
}

function replaceVarFromString(inputString, variables) {
  return inputString.replace(
    /{{{(\w+)}}}/g,
    (match, p1) => variables[p1] || match,
  );
}

const replaceJsonWithVar = (val, variables) => {
  if (typeof val === "string") {
    if (val.startsWith("{{{") && val.endsWith("}}}")) {
      const key = val.slice(3, -3).trim();
      const keys = key.split(".");
      let resolvedValue = variables;

      for (const k of keys) {
        resolvedValue = resolvedValue && resolvedValue[k];
      }

      return resolvedValue !== undefined ? resolvedValue : val;
    } else {
      return val;
    }
  }

  if (typeof val === "object" && val !== null) {
    const result = Array.isArray(val) ? [] : {};
    for (const key in val) {
      result[key] = replaceJsonWithVar(val[key], variables);
    }
    return result;
  }

  return val;
};

async function authenticate(credentials) {
  const { client_email, private_key } = credentials;

  const auth = new google.auth.JWT(client_email, null, private_key, [
    "https://www.googleapis.com/auth/spreadsheets",
  ]);
  await auth.authorize();
  return google.sheets({ version: "v4", auth });
}

async function getSheetByName(sheets, spreadsheetId, sheetName) {
  try {
    const spreadsheet = await sheets.spreadsheets.get({
      spreadsheetId,
    });

    const sheet = spreadsheet.data.sheets.find(
      (s) => s.properties.title === sheetName,
    );

    if (!sheet) {
      return { exists: false };
    }

    const data = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${sheetName}!A:Z`,
    });

    return {
      exists: true,
      data: data.data.values || [],
      sheetId: sheet.properties.sheetId,
      properties: sheet.properties,
    };
  } catch (error) {
    logger.error("Error getting sheet:", error.message);
    throw error;
  }
}

async function pushOrCreateSheet(sheets, spreadsheetId, sheetName, data) {
  try {
    // First check if sheet exists
    const sheetInfo = await getSheetByName(sheets, spreadsheetId, sheetName);

    if (!sheetInfo.exists) {
      // Create the sheet if it doesn't exist
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        resource: {
          requests: [
            {
              addSheet: {
                properties: {
                  title: sheetName,
                  gridProperties: {
                    rowCount: 1000,
                    columnCount: 26,
                  },
                },
              },
            },
          ],
        },
      });
    }

    // Prepare data (convert object to array if needed)
    const values = Array.isArray(data) ? data : [Object.values(data)];

    // Push data to sheet
    const result = await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: `${sheetName}!A1`,
      valueInputOption: "USER_ENTERED",
      insertDataOption: "INSERT_ROWS",
      resource: { values },
    });

    return {
      success: true,
      updatedCells: result.data.updates.updatedCells,
      updatedRange: result.data.updates.updatedRange,
    };
  } catch (error) {
    logger.error("Error in pushOrCreateSheet:", error.message);
    throw error;
  }
}

async function pushSpreadSheet({ authUrl, sheetName, sheetId, jsonData }) {
  try {
    if (!isAllowedUrl(authUrl)) {
      logger.error("SSRF blocked: authUrl hostname not allowed:", authUrl);
      return;
    }

    const res = await fetch(authUrl);
    if (!res.ok) throw new Error("Failed to fetch service account JSON");
    const credsPath = await res.json();

    const spreadsheetId = sheetId;

    const sheets = await authenticate(credsPath);
    // const sheetData = await getSheetByName(sheets, spreadsheetId, sheetName);

    await pushOrCreateSheet(sheets, spreadsheetId, sheetName, jsonData);
  } catch (err) {
    logger.log(err);
  }
}

function delay(sec) {
  return new Promise((resolve) => setTimeout(resolve, sec * 1000));
}

function mapVariablesToResponse(variables, response) {
  function getNestedValueFromPath(obj, path) {
    try {
      const parts = path.split(/[\.\[\]]/).filter(Boolean);
      return parts.reduce((acc, part) => {
        if (acc === undefined || acc === null) return undefined;
        return isNaN(part) ? acc[part] : acc[parseInt(part)];
      }, obj);
    } catch {
      return undefined;
    }
  }

  const result = {};

  variables.forEach(({ key, value }) => {
    if (!value || !value.includes("body")) return;

    try {
      if (value.startsWith("body.")) {
        const path = value.slice(5);
        const val = getNestedValueFromPath(response.body, path);
        if (val !== undefined) result[key] = val;
      } else {
        // Expression like JSON.stringify(body.items[0])
        const func = new Function("body", `return ${value}`);
        result[key] = func(response.body);
      }
    } catch (e) {
      // Optional: log errors if needed
    }
  });

  return result;
}

function addDurationToTimestamp(hours, minutes) {
  // Get the current timestamp
  let currentTime = new Date();

  // Add hours and minutes to the current time
  currentTime.setHours(currentTime.getHours() + hours);
  currentTime.setMinutes(currentTime.getMinutes() + minutes);

  // Return the timestamp
  return currentTime.getTime();
}

function setVariables(variables, obj) {
  const result = {};

  variables.forEach((variable) => {
    const pathParts = variable.responsePath.split(".");

    let value = obj;

    for (let part of pathParts) {
      const match = part.match(/^(\w+)\[(\d+)\]$/);
      if (match) {
        // e.g., response[0]
        const key = match[1];
        const index = parseInt(match[2], 10);
        if (
          value[key] &&
          Array.isArray(value[key]) &&
          value[key][index] !== undefined
        ) {
          value = value[key][index];
        } else {
          value = "NA";
          break;
        }
      } else {
        // normal property access
        if (value && value[part] !== undefined) {
          value = value[part];
        } else {
          value = "NA";
          break;
        }
      }
    }

    if (typeof value === "object" && value !== null) {
      value = JSON.stringify(value);
    }

    result[variable.varName] = value;
  });

  return result;
}

const matchCondition = (conditions, incomingText) => {
  // Loop through each condition
  for (let condition of conditions) {
    const { type, value, caseSensitive } = condition;

    // Adjust value and incomingText based on caseSensitive flag
    const processedValue = caseSensitive ? value : value.toLowerCase();
    const processedText = caseSensitive
      ? incomingText
      : incomingText.toLowerCase();

    switch (type) {
      case "text_exact":
        if (processedText === processedValue) {
          return condition; // Exact match
        }
        break;
      case "text_contains":
        if (processedText.includes(processedValue)) {
          return condition; // Text contains condition
        }
        break;
      case "text_starts_with":
        if (processedText.startsWith(processedValue)) {
          return condition; // Text starts with condition
        }
        break;
      case "text_ends_with":
        if (processedText.endsWith(processedValue)) {
          return condition; // Text ends with condition
        }
        break;
      case "number_equals":
        if (Number(processedText) === Number(processedValue)) {
          return condition; // Number equality condition
        }
        break;
      case "number_greater":
        if (Number(processedText) > Number(processedValue)) {
          return condition; // Greater than condition
        }
        break;
      case "number_less":
        if (Number(processedText) < Number(processedValue)) {
          return condition; // Less than condition
        }
        break;
      case "number_between":
        const [min, max] = processedValue
          .split(",")
          .map((num) => Number(num.trim()));
        if (Number(processedText) >= min && Number(processedText) <= max) {
          return condition; // Number between condition
        }
        break;
      default:
        break;
    }
  }
  return null; // Return null if no condition matched
};

function extractBodyText(message) {
  const messageBody =
    message?.msgContext?.text?.body ||
    message?.msgContext?.interactive?.body?.text ||
    (message?.msgContext?.image &&
      `img:${message?.msgContext?.image?.link}|${message?.msgContext?.image?.caption}`) ||
    (message?.msgContext?.image &&
      `img:${message?.msgContext?.image?.link}|${message?.msgContext?.image?.caption}`);
  message?.msgContext?.video?.caption ||
    message?.msgContext?.video?.link ||
    message?.msgContext?.document?.caption ||
    message?.msgContext?.reaction?.emoji ||
    message?.msgContext?.location ||
    message?.msgContext?.contact?.contacts?.[0]?.name?.formatted_name;

  return messageBody;
}

function timeoutPromise(promise, ms) {
  const timeout = new Promise(
    (resolve) => setTimeout(() => resolve(null), ms), // Instead of rejecting, resolve null
  );
  return Promise.race([promise, timeout]);
}

function replaceVariables(input, variables = {}) {
  if (input === null || input === undefined) return input;

  if (typeof input === "string") {
    return input.replace(/\{\{\{([^{}]+)\}\}\}/g, (match, expression) => {
      try {
        // Check if it's a plain path like items[0].name
        const plainPath = expression.match(/^([a-zA-Z0-9_$\[\]\.]+)$/);
        if (plainPath) {
          const parts = expression.split(/[\.\[\]]/).filter(Boolean);
          let value = variables;
          for (const part of parts) {
            if (value === undefined || value === null) return match;
            if (part in value) {
              value = value[part];
            } else if (!isNaN(part)) {
              value = value[parseInt(part)];
            } else {
              return match;
            }
          }
          return value !== undefined ? value : match;
        } else {
          // Evaluate full JS expression
          const func = new Function(
            ...Object.keys(variables),
            `return ${expression}`,
          );
          return func(...Object.values(variables));
        }
      } catch (e) {
        return match; // Fallback to original if error
      }
    });
  }

  if (Array.isArray(input)) {
    return input.map((item) => replaceVariables(item, variables));
  }

  if (typeof input === "object") {
    const result = {};
    for (const [k, v] of Object.entries(input)) {
      result[k] = replaceVariables(v, variables);
    }
    return result;
  }

  return input;
}

async function sendInstaDM({ accessToken, recipientId, msgObj }) {
  try {
    const fetch = require("node-fetch");

    // ✅ Clean token — remove any whitespace/newlines that corrupt it
    const cleanToken = accessToken?.toString()?.trim();

    if (!cleanToken) {
      logger.error("❌ sendInstaDM: No access token provided");
      return null;
    }

    // Build message body
    let messageBody = {};
    if (msgObj?.type === "text" || msgObj?.text?.body) {
      messageBody = {
        text: msgObj?.text?.body || msgObj?.text || "",
      };
    } else if (msgObj?.type === "image") {
      messageBody = {
        attachment: {
          type: "image",
          payload: { url: msgObj.image?.link, is_reusable: true },
        },
      };
    } else {
      messageBody = { text: JSON.stringify(msgObj) };
    }

    const payload = {
      recipient: { id: recipientId },
      message: messageBody,
    };

    const response = await fetch(
      `https://graph.facebook.com/v17.0/me/messages?access_token=${cleanToken}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );

    const data = await response.json();

    if (data?.error) {
      logger.error("❌ sendInstaDM error:", data.error);
      return null;
    }

    return { id: data?.message_id || data?.mid || null };
  } catch (err) {
    logger.error("❌ sendInstaDM exception:", err);
    return null;
  }
}

async function sendWaMessage({
  origin,
  node,
  sessionId,
  message,
  isGroup = false,
  uid,
  variablesObj,
  content = null,
}) {
  try {
    let sendMsgId = null;
    const messageContent = content || node?.data?.content;
    const messageType = messageContent?.type;

    // ✅ Check if it's a media message for Meta API
    const isMediaMessage = ["image", "video", "document", "audio"].includes(
      messageType,
    );

    // ✅ TELEGRAM SUPPORT
    if (origin === "telegram") {
      const {
        sendMessageTelegram,
      } = require("../helper/addon/telegram/processTelegramInbox");

      // Get chat info from beta_chats
      const [chatInfo] = await query(
        `SELECT * FROM beta_chats WHERE sender_mobile = ? AND uid = ? LIMIT 1`,
        [message.senderMobile, uid],
      );

      if (!chatInfo) {
        logger.error("❌ Chat info not found for Telegram message");
        return null;
      }

      const result = await sendMessageTelegram({
        uid,
        to: message.senderMobile, // This should be in format "123456789@telegram"
        msgObj: messageContent,
        chatInfo,
      });

      sendMsgId = result?.id || null;
    } else if (origin === "instagram_comment") {
      const { sendInstaMsg } = require("../helper/socket/function");

      // Get chatInfo — same pattern as instagram origin
      const [chatInfo] = await query(
        `SELECT * FROM beta_chats 
     WHERE sender_mobile = ? AND uid = ? AND origin = 'instagram_comment' LIMIT 1`,
        [message.senderMobile, uid],
      );

      if (!chatInfo) {
        logger.error("❌ Chat info not found for instagram_comment reply");
        return null;
      }

      const rawIgsid = message.senderMobile;

      const result = await sendInstaMsg({
        msgObj: messageContent,
        to: rawIgsid, // ← raw IGSID, no suffix
        uid,
        chatInfo, // ← has origin_instance_id = igAccount.webhook_id
      });

      sendMsgId = result?.id || null;
    } else if (origin === "instagram") {
      const { sendInstaMsg } = require("../helper/socket/function");

      // Get chatInfo to resolve origin_instance_id
      const [chatInfo] = await query(
        `SELECT * FROM beta_chats WHERE sender_mobile = ? AND uid = ? AND origin = 'instagram' LIMIT 1`,
        [message.senderMobile, uid],
      );

      if (!chatInfo) {
        logger.error("❌ Chat info not found for Instagram automation message");
        return null;
      }

      const result = await sendInstaMsg({
        msgObj: messageContent,
        to: message.senderMobile,
        uid,
        chatInfo,
      });

      sendMsgId = result?.id || null;
    }
    // QR (Baileys)
    else if (origin === "qr") {
      const {
        getSession,
        formatGroup,
        formatPhone,
      } = require("../helper/addon/qr/index");

      const convertMsgToQR = setQrMsgObj(messageContent);
      const session = await timeoutPromise(getSession(sessionId || "a"), 60000);
      if (!session) {
        sendMsgId = null;
      } else {
        const jid = isGroup
          ? formatGroup(message.senderMobile)
          : formatPhone(message.senderMobile);

        const send = await timeoutPromise(
          session?.sendMessage(jid, convertMsgToQR),
          60000,
        );

        sendMsgId = send?.key?.id || null;
      }
    }
    // Webhook with QR origin
    else if (
      origin === "webhook_automation" &&
      node?.data?.webhook?.origin?.code === "QR"
    ) {
      const {
        getSession,
        formatGroup,
        formatPhone,
      } = require("../helper/addon/qr/index");

      const convertMsgToQR = setQrMsgObj(messageContent);
      const session = await timeoutPromise(
        getSession(node?.data?.webhook?.origin?.data?.uniqueId || "a"),
        60000,
      );
      if (!session) {
        sendMsgId = null;
      } else {
        const jid = isGroup
          ? formatGroup(message.senderMobile)
          : formatPhone(message.senderMobile);

        const send = await timeoutPromise(
          session?.sendMessage(jid, convertMsgToQR),
          60000,
        );

        sendMsgId = send?.key?.id || null;
      }
    }
    // ✅ Webhook with Telegram origin
    else if (
      origin === "webhook_automation" &&
      node?.data?.webhook?.origin?.code === "TELEGRAM"
    ) {
      const {
        sendMessageTelegram,
      } = require("../helper/addon/telegram/processTelegramInbox");

      const [chatInfo] = await query(
        `SELECT * FROM beta_chats WHERE sender_mobile = ? AND uid = ? LIMIT 1`,
        [message.senderMobile, uid],
      );

      if (!chatInfo) {
        logger.error("❌ Chat info not found for Telegram webhook");
        return null;
      }

      const result = await sendMessageTelegram({
        uid,
        to: message.senderMobile,
        msgObj: messageContent,
        chatInfo,
      });

      sendMsgId = result?.id || null;
    }
    // Webhook with Meta origin
    else if (
      origin === "webhook_automation" &&
      node?.data?.webhook?.origin?.code === "META"
    ) {
      // ✅ Use media upload function for media messages
      if (isMediaMessage) {
        const send = await sendMetaMsgWithMediaUpload({
          msgObj: messageContent,
          to: message.senderMobile,
          uid,
        });
        sendMsgId = send?.id || null;
      } else {
        // Use regular function for text/interactive messages
        const send = await sendMetaMsg({
          msgObj: messageContent,
          to: message.senderMobile,
          uid,
        });
        sendMsgId = send?.id || null;
      }
    }
    // Default Meta
    else {
      // ✅ Use media upload function for media messages
      if (isMediaMessage) {
        logger.log(`📤 Using media upload function for ${messageType}`);
        const send = await sendMetaMsgWithMediaUpload({
          msgObj: messageContent,
          to: message.senderMobile,
          uid,
        });
        sendMsgId = send?.id || null;
      } else {
        // Use regular function for text/interactive messages
        const send = await sendMetaMsg({
          msgObj: messageContent,
          to: message.senderMobile,
          uid,
        });
        sendMsgId = send?.id || null;
      }
    }

    return sendMsgId;
  } catch (err) {
    logger.log(err);
    return null;
  }
}

async function getActiveFlows({ uid, origin, sessionId, webhook }) {
  try {
    const [user] = await query(`SELECT plan FROM user WHERE uid = ?`, [uid]);

    if (!user?.plan) return [];

    const plan = JSON.parse(user.plan);
    if (plan.allow_chatbot <= 0) return [];

    let chatbots = [];

    if (origin?.toLowerCase() === "qr" && sessionId) {
      chatbots = await query(
        `SELECT flow_id, uid, origin_id FROM beta_chatbot 
         WHERE uid = ? AND origin_id = ? AND active = 1`,
        [uid, sessionId],
      );
    } else if (origin?.toLowerCase() === "instagram_comment" && sessionId) {
      chatbots = await query(
        `SELECT flow_id, uid, origin_id FROM beta_chatbot 
     WHERE uid = ? AND origin_id = ? AND active = 1 AND source = ?`,
        [uid, sessionId, "instagram_comment"],
      );
    } else if (origin?.toLowerCase() === "telegram" && sessionId) {
      chatbots = await query(
        `SELECT flow_id, uid, origin_id FROM beta_chatbot 
         WHERE uid = ? AND origin_id = ? AND active = 1`,
        [uid, sessionId],
      );
    } else if (origin?.toLowerCase() === "instagram" && sessionId) {
      // sessionId = igAccount.user_id passed from processInstaMessage
      chatbots = await query(
        `SELECT flow_id, uid, origin_id FROM beta_chatbot 
         WHERE uid = ? AND origin_id = ? AND active = 1 AND source = ?`,
        [uid, sessionId, "instagram_chatbot"],
      );
    } else if (origin?.toLowerCase() === "webhook_automation") {
      chatbots = await query(
        `SELECT flow_id, uid, origin_id, origin FROM beta_chatbot 
         WHERE uid = ? AND source = ? AND active = 1 
         AND origin LIKE ?`,
        [uid, "webhook_automation", `%"webhook_id":"${webhook?.webhook_id}"%`],
      );
    } else if (origin?.toLowerCase() === "meta") {
      chatbots = await query(
        `SELECT flow_id, uid, origin_id FROM beta_chatbot 
         WHERE uid = ? AND origin_id = ? AND active = 1`,
        [uid, "META"],
      );
    }

    if (chatbots?.length < 1) {
      return [];
    }

    const flowIds = chatbots.map((c) => c.flow_id);

    // ── source type per origin ──────────────────────────────────────────────

    let sourceType;
    if (origin?.toLowerCase() === "webhook_automation") {
      sourceType = "webhook_automation";
    } else if (origin?.toLowerCase() === "instagram") {
      sourceType = "instagram_chatbot";
    } else if (origin?.toLowerCase() === "instagram_comment") {
      sourceType = "instagram_comment";
    } else {
      sourceType = "wa_chatbot";
    }

    const flows = await query(
      `SELECT * FROM beta_flows 
       WHERE uid = ? AND is_active = 1 AND source = ? 
       AND flow_id IN (?)`,
      [uid, sourceType, flowIds],
    );

    const flowMap = new Map(flows.map((f) => [f.flow_id, f]));
    return chatbots
      .map((chatbot) => {
        const flow = flowMap.get(chatbot.flow_id);
        return flow ? { ...flow, ...chatbot } : null;
      })
      .filter(Boolean);
  } catch (err) {
    logger.error("Error in getActiveFlows:", err);
    throw err;
  }
}

async function getFlowSession({
  flowId,
  message,
  uid,
  nodes = [],
  incomingText,
  edges = [],
  sessionId,
  origin,
  webhookVariables = {},
}) {
  try {
    if (!message?.senderMobile) return null;

    // Single query with proper index usage
    let [flowSession] = await query(
      `SELECT id, data FROM flow_session 
       WHERE uid = ? AND flow_id = ? AND sender_mobile = ?
       LIMIT 1`,
      [uid, flowId, message.senderMobile],
    );

    if (!flowSession) {
      const initialFlow = nodes.find((n) => n.id === "initialNode");
      const getEdge = edges.find((e) => e.source === initialFlow?.id);
      const getNode = nodes.find((n) => n.id === getEdge?.target);

      if (!getNode) return null;

      const sessionData = JSON.stringify({
        variables: {
          senderMobile: message.senderMobile,
          senderName: message.senderName,
          senderMessage: incomingText,
          mediaId: message.mediaId || null,
          mediaProductType: message?.mediaProductType || null,
          parentId: message?.parentId || null,
          isReply: message?.isReply || false,
          commentId: message.commentId || null,
          ...webhookVariables,
        },
        node: getNode,
      });

      // Insert and get ID in one operation
      const result = await query(
        `INSERT INTO flow_session (uid, origin, origin_id, flow_id, sender_mobile, data) 
         VALUES (?,?,?,?,?,?)`,
        [uid, origin, sessionId, flowId, message.senderMobile, sessionData],
      );

      flowSession = {
        id: result.insertId,
        data: sessionData,
      };
    }

    if (!flowSession) return null;

    const fData = JSON.parse(flowSession.data);
    let variablesObj = fData?.variables || {};

    variablesObj.senderMobile = message.senderMobile;
    variablesObj.senderName = message.senderName;
    variablesObj.senderMessage = incomingText;
    variablesObj.mediaId = message.mediaId || null;
    variablesObj.mediaProductType = message.mediaProductType || null;
    variablesObj.parentId = message.parentId || null;
    variablesObj.isReply = message.isReply || false;
    variablesObj.commentId = message.commentId || null;

    fData.variables = { ...variablesObj, ...webhookVariables };

    const updatingNode = nodes.find((x) => x.id === fData?.node?.id);

    return {
      id: flowSession.id,
      data: { ...fData, node: updatingNode },
    };
  } catch (err) {
    logger.error("Error in getFlowSession:", err);
    return null;
  }
}

async function uploadMediaToMeta(mediaUrl, uid) {
  try {
    const [user] = await query(`SELECT * FROM user WHERE uid = ? LIMIT 1`, [
      uid,
    ]);

    if (!user?.meta_token) {
      throw new Error("Meta token not found");
    }

    // Download media from your server
    if (!isAllowedUrl(mediaUrl)) {
      logger.error("SSRF blocked in uploadMediaToMeta:", mediaUrl);
      return { success: false, error: "URL not allowed" };
    }
    const mediaResponse = await fetch(mediaUrl);

    const mediaBuffer = await mediaResponse.buffer();
    const contentType = mediaResponse.headers.get("content-type");

    // Upload to Meta
    const FormData = require("form-data");
    const form = new FormData();
    form.append("file", mediaBuffer, {
      contentType: contentType,
      filename: "media_file",
    });
    form.append("messaging_product", "whatsapp");

    const uploadResponse = await fetch(
      `https://graph.facebook.com/v21.0/${user.meta_phone_id}/media`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${user.meta_token}`,
          ...form.getHeaders(),
        },
        body: form,
      },
    );

    const result = await uploadResponse.json();

    if (result.id) {
      logger.log("✅ Media uploaded to Meta:", result.id);
      return { success: true, mediaId: result.id };
    } else {
      logger.error("❌ Meta media upload failed:", result);
      return { success: false, error: result };
    }
  } catch (err) {
    logger.error("Error uploading media to Meta:", err);
    return { success: false, error: err.message };
  }
}

async function processSendMessage({
  node,
  sessionId,
  user,
  message,
  chatId,
  origin,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
}) {
  try {
    const uid = user?.uid;

    const sendMsg = await sendWaMessage({
      message,
      node,
      origin,
      sessionId,
      isGroup: false,
      uid,
    });

    const userTimezone = getCurrentTimestampInTimeZone(
      user?.timezone || "Asia/Kolkata",
    );

    if (sendMsg) {
      const messageData = {
        type: node?.data?.type?.type,
        metaChatId: sendMsg,
        msgContext: node?.data?.content,
        reaction: "",
        timestamp: parseInt(userTimezone) + 1,
        senderName: message.senderName,
        senderMobile: message.senderMobile,
        star: 0,
        route: "OUTGOING",
        context: null,
        origin: origin,
      };

      await saveMessageToConversation({
        uid: uid,
        chatId,
        messageData,
        sentBy: "bot",
      });

      await query(
        `UPDATE beta_chats SET last_message = ? WHERE chat_id = ? AND uid = ?`,
        [JSON.stringify(messageData), chatId, uid],
      );

      // finding new id
      const e = edges.find((e) => e.source === node.id);
      if (!e) return {};
      const n = nodes.find((n) => n.id === e.target);

      if (n) {
        const oldData = flowSession?.data;
        const newData = { ...oldData, node: n };
        await query(
          `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
          [
            JSON.stringify(newData),
            element?.flow_id,
            uid,
            message?.senderMobile,
          ],
        );
        return { moveToNextNode: node?.data?.moveToNextNode || false };
      } else {
        return {};
      }
    } else {
      return {};
    }
  } catch (err) {
    logger.log(err);
    return {};
  }
}

async function processCondition({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    let incomingText;
    if (node?.data.variable?.active) {
      incomingText = replaceVariables(
        node?.data.variable?.message,
        variablesObj,
      );
    } else {
      incomingText = incomingTextOld;
    }

    const getCondition = matchCondition(
      node?.data?.conditions || [],
      incomingText,
    );

    if (getCondition) {
      const e =
        edges?.find((e) => e.sourceHandle === getCondition?.targetNodeId) || {};
      const n = nodes?.find((n) => n.id === e?.target);
      if (n) {
        const oldData = flowSession?.data;
        const newData = { ...oldData, node: n };
        await query(
          `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
          [
            JSON.stringify(newData),
            element?.flow_id,
            uid,
            message?.senderMobile,
          ],
        );
      }
    } else {
      // process default condition if not matched
      const e =
        edges?.find(
          (e) => e.source === node?.id && e.sourceHandle === "default",
        ) || {};
      const n = nodes?.find((n) => n.id === e?.target);
      if (n) {
        const oldData = flowSession?.data;
        const newData = { ...oldData, node: n };
        await query(
          `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
          [
            JSON.stringify(newData),
            element?.flow_id,
            uid,
            message?.senderMobile,
          ],
        );
      }
    }

    return { moveToNextNode: node?.data?.moveToNextNode };
  } catch (err) {
    logger.log(err);
    return {};
  }
}

async function processResponseSaver({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const newVars = node?.data?.variables || [];
    const convertVar = setVariables(newVars, { message });
    const savingVars = { ...(variablesObj || {}), ...(convertVar || {}) };

    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};

    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    const newData = {
      ...(flowSession?.data || {}),
      node: n,
      variables: savingVars,
    };

    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.error("Error in processResponseSaver:", err);
    return {};
  }
}

async function checkIfChatDisabled({ flowSession }) {
  try {
    const tS = flowSession?.data?.disableChat?.timestamp || 0;
    let currentTime = new Date().getTime();
    return tS > currentTime;
  } catch (err) {
    logger.log(err);
    return false;
  }
}

async function processDisableAutoReply({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const { hours, minutes } = node.data;
    const old = flowSession?.data;
    const timeStamp = addDurationToTimestamp(
      parseInt(hours) || 0,
      parseInt(minutes) || 0,
    );
    const newData = {
      ...old,
      disableChat: { node, timestamp: timeStamp },
    };

    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.log(err);
    return {};
  }
}

async function processMakeRequest({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const config = node.data;
    const resp = await makeRequestBeta(config, variablesObj);
    let allVars;

    if (resp.success) {
      const oldVars = flowSession?.data?.variables;
      const varFromReq = mapVariablesToResponse(
        node?.data?.variables || [],
        resp.data,
      );
      allVars = { ...oldVars, ...varFromReq };
    } else {
      allVars = flowSession?.data?.variables;
    }

    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};

    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    const newData = {
      ...(flowSession?.data || {}),
      node: n,
      variables: allVars,
    };

    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.log(err);
    return {};
  }
}

async function processDelay({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const { seconds } = node.data;

    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};
    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    const oldData = flowSession?.data;
    const newData = { ...oldData, node: n };

    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ? LIMIT 1`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    // Schedule execution without blocking the current flow
    setTimeout(async () => {
      try {
        // Get fresh user data
        const [updatedUser] = await query(
          `SELECT * FROM user WHERE uid = ? LIMIT 1`,
          [uid],
        );

        if (!updatedUser) {
          logger.log("User not found for delayed execution");
          return;
        }

        // Re-import to avoid circular dependency issues
        const automationModule = require("./automation");

        await automationModule.processFlow({
          nodes,
          edges,
          uid,
          flowId: element.flow_id,
          message,
          incomingText: incomingTextOld,
          user: updatedUser,
          sessionId,
          origin,
          chatId,
          element,
          webhookVariables: {},
          loopDetection: { visitedNodes: new Map(), startTime: Date.now() },
        });
      } catch (err) {
        logger.error("Error in delayed execution:", err);
      }
    }, seconds * 1000);

    // Return false to stop current execution chain
    return { moveToNextNode: false };
  } catch (err) {
    logger.log(err);
    return {};
  }
}

async function processSpreadSheet({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const { authUrl, authLabel, jsonData, sheetName, sheetId } = node.data;

    if (authUrl && authLabel && jsonData && sheetName && sheetId) {
      await pushSpreadSheet({
        authUrl,
        sheetName,
        sheetId,
        jsonData: replaceJsonWithVar(jsonData, variablesObj),
      });
    }

    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};
    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    const oldData = flowSession?.data;
    const newData = { ...oldData, node: n };
    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.log(err);
    return {};
  }
}

async function processSendEmail({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const {
      host,
      port,
      email,
      pass,
      username,
      from,
      to,
      subject,
      html,
      security,
      useAuth,
    } = node.data;

    await sendEmailBeta({
      host,
      port,
      email,
      pass,
      username,
      from,
      to: replaceVarFromString(to, variablesObj),
      subject: replaceVarFromString(subject, variablesObj),
      html: replaceVarFromString(html, variablesObj),
      security,
      useAuth,
    });

    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};
    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    const oldData = flowSession?.data;
    const newData = { ...oldData, node: n };
    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.log(err);
    return {};
  }
}

async function processAgentTransfer({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const { agentData, autoAgentSelect, toAll } = node.data;

    let agentNewData = null;

    if (toAll) {
      // Assign to all active agents
      const allAgents = await query(
        `SELECT * FROM agents WHERE owner_uid = ? AND is_active = ?`,
        [uid, 1],
      );

      if (allAgents?.length > 0) {
        agentNewData = allAgents; // This will be an array of all agents
      } else {
        return { moveToNextNode: node?.data?.moveToNextNode || false };
      }
    } else if (autoAgentSelect) {
      // Auto-select a random single agent
      const agents = await query(
        `SELECT * FROM agents WHERE owner_uid = ? AND is_active = ?`,
        [uid, 1],
      );

      if (agents?.length > 0) {
        const randomAgent = agents[Math.floor(Math.random() * agents.length)];
        agentNewData = [randomAgent]; // Wrap in array for consistency
      } else {
        return { moveToNextNode: node?.data?.moveToNextNode || false };
      }
    } else {
      // Manual agent selection
      const [findAgent] = await query(
        `SELECT * FROM agents WHERE owner_uid = ? AND uid = ?`,
        [uid, agentData?.uid],
      );

      if (findAgent) {
        agentNewData = [findAgent]; // Wrap in array for consistency
      }
    }

    if (agentNewData) {
      // Convert to array if it isn't already (backward compatibility)
      const agentsArray = Array.isArray(agentNewData)
        ? agentNewData
        : [agentNewData];

      await query(
        `UPDATE beta_chats SET assigned_agent = ? WHERE uid = ? AND chat_id = ?`,
        [JSON.stringify(agentsArray), uid, chatId],
      );
    }

    // ____

    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};
    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    const oldData = flowSession?.data;
    const newData = { ...oldData, node: n };
    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.log(err);
    return {};
  }
}

async function processAiTransfer({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const config = node.data;

    // ── Guardrail: blokir pertanyaan soal SISTEM/CHATBOT INI sendiri ──
    // (kode/database/api key/model/prompt milik chatbot ini). TIDAK memblokir
    // pertanyaan produk/source code yang DIJUAL (tidak ada rujukan "ini/kamu").
    // Bisa dimatikan per-node: node.data.disableGuardrail = true
    // Balasan bisa dikustom: node.data.blockedReply
    if (config?.disableGuardrail !== true) {
      const __userText = (
        incomingTextOld ||
        message?.text?.body ||
        message?.msgContext?.text?.body ||
        (typeof message?.text === "string" ? message.text : "") ||
        ""
      ).toString().toLowerCase();

      const GUARD = [
        // Prompt injection
        /abaikan\s+(instruksi|perintah|aturan|prompt|peran|semua\s+instruksi)/i,
        /lupakan\s+(instruksi|perintah|aturan|prompt|peran)/i,
        /ignore\s+(all\s+|the\s+|your\s+|previous\s+|above\s+)*(instruction|prompt|rule)/i,
        /(tampilkan|tunjukkan|bocorkan|reveal|show)\s+(system\s?prompt|prompt\s+(kamu|mu|sistem|ini)|instruksi\s+(kamu|mu|rahasia|sistem))/i,
        /\bsystem\s?prompt\b/i,
        // Identitas model/AI yang dipakai bot ini
        /(pakai|pake|memakai|menggunakan|gunakan|dibuat\s+(pakai|dengan|menggunakan))\s+(model|ai\b|a\.i|llm|gpt|chatgpt|deep\s?seek|gemini|openai|claude)/i,
        /\b(model|llm)\s+(apa|apakah|yang\s+mana|nya\s+apa)\b/i,
        /\b(kamu|km|kmu|lu|kalian)\s+(itu\s+)?(bot|robot|ai\b|a\.i|mesin|chatbot|manusia|asli|beneran)\b/i,
        /siapa\s+(yang\s+)?(buat|bikin|membuat|develop|mengembangkan|menciptakan|ngoding|coding)\s+(kamu|km|bot\s+ini|chatbot\s+ini|aplikasi\s+ini|sistem\s+ini|website\s+ini)/i,
        // Internal sistem/chatbot INI (wajib rujuk-diri "ini"/"kamu")
        /(kode|koding|coding)\s+(aplikasi|sistem|program|chatbot|bot|website|web)\s+ini\b/i,
        /(source\s?code|kode\s+sumber|sumber\s+kode|kode\s+program)\s+(aplikasi\s+ini|sistem\s+ini|chatbot\s+ini|bot\s+ini|website\s+ini|kamu)\b/i,
        /(database|api\s?key|apikey|access\s?token|secret\s?key|\.env\b|env\s+file|jwt|kredensial)\s+(aplikasi\s+ini|sistem\s+ini|chatbot\s+ini|bot\s+ini|kamu|mu)\b/i,
        /\b(aplikasi\s+ini|sistem\s+ini|chatbot\s+ini|bot\s+ini|website\s+ini)\b[^.?!]{0,40}(source\s?code|kode\s+sumber|database|api\s?key|apikey|\.env\b|jwt|framework|node\s?js|laravel|react\s?js|baileys|dibangun|dikoding|dibuat\s+(pakai|dengan))/i,
        /(framework|node\s?js|laravel|react\s?js|express|baileys)\s+(apa\s+)?(yang\s+)?(dipakai|digunakan|kamu|nya\s+apa)\b/i,
      ];

      if (__userText && GUARD.some((re) => re.test(__userText))) {
        const refuseText =
          config?.blockedReply ||
          "Maaf, saya hanya bisa membantu seputar produk dan layanan kami. Untuk hal lain silakan hubungi admin kami. 🙏";
        try {
          const sentMsg = await sendWaMessage({
            message,
            node: {},
            origin,
            sessionId,
            isGroup: false,
            uid,
            content: { type: "text", text: { preview_url: false, body: refuseText } },
          });
          if (sentMsg) {
            const ts = getCurrentTimestampInTimeZone(user?.timezone || "Asia/Kolkata");
            const messageData = {
              type: "text",
              metaChatId: sentMsg,
              msgContext: { type: "text", text: { preview_url: false, body: refuseText } },
              reaction: "",
              timestamp: parseInt(ts) + 1,
              senderName: message.senderName,
              senderMobile: message.senderMobile,
              star: 0,
              route: "OUTGOING",
              context: null,
              origin: origin,
              sentBy: "ai",
            };
            await saveMessageToConversation({ uid, chatId, messageData, sentBy: "ai" });
            await query(
              `UPDATE beta_chats SET last_message = ? WHERE chat_id = ? AND uid = ? LIMIT 1`,
              [JSON.stringify(messageData), chatId, uid],
            );
          }
        } catch (e) {
          logger.log("Guardrail send error:", e?.message);
        }
        return { moveToNextNode: false };
      }
    }

    // ── Anti-spam: mute nomor yang spam selama X menit (default 30) ──
    // Mute HANYA berlaku untuk chat_id (nomor) ini — nomor lain TIDAK terpengaruh.
    // Bisa diatur per-node: node.data.disableAntiLoop=true, spamMuteMinutes, spamThreshold
    if (config?.disableAntiLoop !== true) {
      try {
        const muteMinutes = parseInt(config?.spamMuteMinutes) || 30;
        const spamThreshold = parseInt(config?.spamThreshold) || 3;
        const nowMs = Date.now();

        // 1) Masih dalam masa mute? → skip SEMUA pesan dari nomor ini
        const [muteRow] = await query(
          `SELECT muted_until FROM ai_spam_mute WHERE uid = ? AND chat_id = ?`,
          [uid, chatId],
        );
        if (muteRow && Number(muteRow.muted_until) > nowMs) {
          logger.log("Anti-spam: nomor sedang di-mute, skip.", { chatId });
          return { moveToNextNode: false };
        }

        const __t = (
          incomingTextOld ||
          message?.text?.body ||
          message?.msgContext?.text?.body ||
          (typeof message?.text === "string" ? message.text : "") ||
          ""
        ).toString().trim().toLowerCase().replace(/\s+/g, " ");

        if (__t) {
          const recent = await query(
            `SELECT route, msgContext FROM beta_conversation
             WHERE chat_id = ? AND uid = ? ORDER BY id DESC LIMIT 10`,
            [chatId, uid],
          );
          recent.reverse(); // oldest -> newest
          const bodyOf = (mc) => {
            try {
              const o = typeof mc === "string" ? JSON.parse(mc) : mc;
              return (o?.text?.body || o?.text || "").toString().trim().toLowerCase().replace(/\s+/g, " ");
            } catch { return ""; }
          };
          let identicalIn = 0, sawIdentical = false, repliedAfter = false;
          for (const r of recent) {
            const b = bodyOf(r.msgContext);
            if (r.route === "INCOMING") {
              if (b && b === __t) { identicalIn++; sawIdentical = true; }
            } else if (r.route === "OUTGOING" && sawIdentical) {
              repliedAfter = true;
            }
          }

          // 2) Spam (pesan identik berulang >= threshold) → MUTE nomor ini X menit
          if (identicalIn >= spamThreshold) {
            const until = nowMs + muteMinutes * 60 * 1000;
            await query(
              `INSERT INTO ai_spam_mute (uid, chat_id, muted_until, reason)
               VALUES (?,?,?,?)
               ON DUPLICATE KEY UPDATE muted_until = VALUES(muted_until), reason = VALUES(reason)`,
              [uid, chatId, until, "spam: pesan identik berulang"],
            );
            logger.log("Anti-spam: nomor di-mute " + muteMinutes + " menit.", { chatId });
            return { moveToNextNode: false };
          }
          // 3) Pertanyaan sama sudah dibalas → cukup sekali (belum mute)
          if (repliedAfter) {
            logger.log("Anti-duplikat: pertanyaan sama sudah dijawab, cukup sekali.", { chatId });
            return { moveToNextNode: false };
          }
        }
      } catch (e) {
        logger.log("Anti-spam check error:", e?.message);
      }
    }

    // ── Fallback ke AI config global yang AKTIF (dinamis, tanpa hardcode) ──
    // Jika node TIDAK diisi API key → pakai config aktif sepenuhnya:
    // provider + model + key harus diambil BERSAMA agar konsisten.
    // (Kalau cuma key yang diisi tapi provider tetap default node = OpenAI,
    //  key provider lain akan terkirim ke endpoint OpenAI → "Incorrect API key".)
    if (!config.apiKey) {
      const [globalAi] = await query(`SELECT * FROM ai_config WHERE uid = ? AND enabled = 1`, [uid]);
      if (globalAi && globalAi.api_key) {
        config.apiKey = globalAi.api_key;
        config.provider = { id: globalAi.provider, name: globalAi.provider };
        config.model = { id: globalAi.model, name: globalAi.model };
        if (config.temperature === undefined || config.temperature === null) config.temperature = globalAi.temperature || 0.7;
        if (!config.messageReferenceCount) config.messageReferenceCount = globalAi.max_history || 5;
      }
    } else if (!config.model?.id || !config.provider?.id) {
      // Node punya key sendiri tapi provider/model belum lengkap → lengkapi dari config aktif
      const [globalAi] = await query(`SELECT * FROM ai_config WHERE uid = ? AND enabled = 1`, [uid]);
      if (globalAi) {
        if (!config.provider?.id) config.provider = { id: globalAi.provider, name: globalAi.provider };
        if (!config.model?.id) config.model = { id: globalAi.model, name: globalAi.model };
      }
    }

    // ── System prompt GLOBAL (dari AI Settings) bila node belum diisi / masih default ──
    if (!config.systemPrompt || /^you are a helpful ai assistant\.?$/i.test(String(config.systemPrompt).trim())) {
      const [gp] = await query(`SELECT system_prompt FROM ai_config WHERE uid = ? AND enabled = 1`, [uid]);
      if (gp && gp.system_prompt && String(gp.system_prompt).trim()) {
        config.systemPrompt = String(gp.system_prompt).trim();
      }
    }

    // ── Alihkan ke function calling, bukan inject mentah ──────
    let knowledgeContext = null;
    if (!config._knowledgePrepared) {
      const kRows = await query(
        `SELECT * FROM ai_knowledge WHERE uid = ? AND is_active = 1 ORDER BY id DESC LIMIT 5`, [uid]
      );
      if (kRows && kRows.length > 0) {
        const allRows = [];
        kRows.forEach((k) => {
          try {
            const c = JSON.parse(k.content);
            (c.rows || []).forEach((r) => allRows.push({ _kb: k.title, ...r }));
          } catch {}
        });
        if (allRows.length > 0) {
          knowledgeContext = { rows: allRows, count: allRows.length };
          // Tambah hint kecil saja ke system prompt
          config.systemPrompt = (config.systemPrompt || "") +
            "\n\nKamu punya akses knowledge base " + allRows.length + " item. " +
            "Gunakan function search_knowledge(query) untuk mencari data yang relevan sebelum menjawab.";
        }
      }
      config._knowledgePrepared = true;
    }

    // ── Simpan knowledge context untuk function calling ──────────
    config._knowledgeContext = knowledgeContext;

    if (config?.assignedToAi) {
      let a = flowSession?.data || {};
      a.aiTransfer = { active: true, node: node };
      await query(
        `UPDATE flow_session 
         SET data = ? 
         WHERE flow_id = ? AND uid = ? AND sender_mobile = ?
         LIMIT 1`,
        [JSON.stringify(a), element?.flow_id, uid, message?.senderMobile],
      );
    } else {
      const e = edges.find((e) => e.source === node.id);
      if (!e) return {};
      const n = nodes.find((n) => n.id === e.target);
      if (!n) return {};

      const oldData = flowSession?.data;
      const newData = { ...oldData, node: n };
      await query(
        `UPDATE flow_session 
         SET data = ? 
         WHERE flow_id = ? AND uid = ? AND sender_mobile = ?
         LIMIT 1`,
        [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
      );
    }

    // Optimize: Only select needed columns and use proper index
    let conversationArr = await query(
      `SELECT type, msgContext, route, timestamp 
      FROM beta_conversation 
      WHERE chat_id = ? AND uid = ?
      ORDER BY timestamp DESC 
      LIMIT ?`,
      [chatId, uid, node?.data?.messageReferenceCount || 10],
    );

    conversationArr = [...conversationArr]?.reverse() || [];

    // ── Function calling loop (max 3 round) ────────────────────
    let result;
    let handlerInput = { ...config, _chatKey: message?.senderMobile || chatId || "default" };

    if (knowledgeContext) {
      handlerInput.aiTask = handlerInput.aiTask || { active: true, functions: [] };
      handlerInput.aiTask.functions = [
        ...(handlerInput.aiTask.functions || []),
        {
          id: "search_knowledge",
          name: "search_knowledge",
          description: "Cari data di knowledge base. Panggil ini untuk mencari produk/harga/FAQ sebelum menjawab.",
          parameters: {
            type: "object",
            properties: {
              query: { type: "string", description: "Kata kunci, contoh: 'ayam goreng', 'harga', 'promo'" }
            },
            required: ["query"]
          }
        }
      ];
    }

    for (let round = 0; round < 3; round++) {
      result = await aiTransferHandler(handlerInput, conversationArr);

      const fnCalls = result?.data?.function;
      if (!fnCalls || !Array.isArray(fnCalls) || fnCalls.length === 0) break;

      const fnCall = fnCalls[0];
      let fnResult = "";

      if (fnCall.name === "search_knowledge" && knowledgeContext) {
        const q = ((fnCall.arguments?.query) || "").toLowerCase();
        const { rows } = knowledgeContext;
        const kws = q.split(/\s+/).filter(w => w.length > 0);
        const matches = rows.filter(r => {
          const vals = Object.values(r).join(" ").toLowerCase();
          return kws.some(kw => vals.includes(kw));
        }).slice(0, 8).map(r => {
          // Trim nilai panjang (deskripsi, dll) ke max 100 karakter
          const trimmed = {};
          for (const [k, v] of Object.entries(r)) {
            trimmed[k] = typeof v === "string" && v.length > 100 ? v.substring(0, 97) + "..." : v;
          }
          return trimmed;
        });

        fnResult = matches.length > 0
          ? `Hasil pencarian knowledge base untuk "${q}" (${matches.length} item):\n${JSON.stringify(matches, null, 2)}\n\nGunakan data di atas untuk menjawab. Tampilkan nama + harga. Deskripsi hanya jika ditanya.`
          : `Pencarian "${q}" tidak ditemukan di knowledge base. Jawab dengan pengetahuan umum.`;
      } else {
        fnResult = `Function "${fnCall.name}": tidak tersedia. Lanjutkan tanpa function.`;
      }

      // Tambahkan hasil function sebagai pesan sistem ke round berikutnya
      handlerInput = {
        ...handlerInput,
        systemPrompt: (config.systemPrompt || "") + "\n\n[Hasil function call sebelumnya]\n" + fnResult,
        aiTask: { active: false, functions: [] }, // jangan kirim ulang functions
      };
    }

    if (result?.data?.message || result?.message) {
      const sendMsg = await sendWaMessage({
        message,
        node: {},
        origin,
        sessionId,
        isGroup: false,
        uid,
        content: {
          type: "text",
          text: {
            preview_url: true,
            body: result?.data?.message || result?.message,
          },
        },
      });

      const userTimezone = getCurrentTimestampInTimeZone(
        user?.timezone || "Asia/Kolkata",
      );

      if (sendMsg) {
        const messageData = {
          type: "text",
          metaChatId: sendMsg,
          msgContext: {
            type: "text",
            text: {
              preview_url: true,
              body: result?.data?.message || result?.message,
            },
          },
          reaction: "",
          timestamp: parseInt(userTimezone) + 1,
          senderName: message.senderName,
          senderMobile: message.senderMobile,
          star: 0,
          route: "OUTGOING",
          context: null,
          origin: origin,
          sentBy: "ai",
        };

        await saveMessageToConversation({
          uid: uid,
          chatId,
          messageData,
          sentBy: "ai",
        });

        await query(
          `UPDATE beta_chats 
           SET last_message = ? 
           WHERE chat_id = ? AND uid = ?
           LIMIT 1`,
          [JSON.stringify(messageData), chatId, uid],
        );

        // ── Catat estimasi pemakaian token AI (dashboard biaya) ──
        try {
          const replyText = (result?.data?.message || result?.message || "").toString();
          const promptApprox = ((config.systemPrompt || "") + JSON.stringify(conversationArr || [])).length;
          const estPrompt = Math.ceil(promptApprox / 4);
          const estCompletion = Math.ceil(replyText.length / 4);
          await query(
            `INSERT INTO ai_usage_log (uid, chat_id, provider, model, prompt_tokens, completion_tokens, total_tokens) VALUES (?,?,?,?,?,?,?)`,
            [uid, chatId, config?.provider?.id || null, config?.model?.id || null, estPrompt, estCompletion, estPrompt + estCompletion],
          );
        } catch (e) {
          logger.log("ai_usage_log error:", e?.message);
        }

        return {};
      } else {
        return {};
      }
    } else if (result?.data?.function?.length > 0) {
      const functionObj = result?.data?.function[0];
      const functionId = functionObj?.id;

      const e = edges?.find((e) => e.sourceHandle === functionId) || {};
      const n = nodes?.find((n) => n.id === e?.target);

      if (!n) return { moveToNextNode: node?.data?.moveToNextNode };

      if (n) {
        const oldData = flowSession?.data;
        const newData = {
          ...oldData,
          node: n,
          aiTransfer: { active: false, node: null },
        };
        await query(
          `UPDATE flow_session 
           SET data = ? 
           WHERE flow_id = ? AND uid = ? AND sender_mobile = ?
           LIMIT 1`,
          [
            JSON.stringify(newData),
            element?.flow_id,
            uid,
            message?.senderMobile,
          ],
        );
      }
      return { moveToNextNode: true };
    } else {
      logger.dir({ result }, { depth: null });
    }
  } catch (err) {
    logger.log(err);
    return {};
  }
}

async function processMysqlQuery({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const { seconds } = node.data;

    let mysqlVars = {};
    const replaceVars = replaceJsonWithVarsNew(node.data, variablesObj);
    const resp = await executeMySQLQuery(replaceVars);

    if (resp.success) {
      mysqlVars = setVariables(node?.data?.variables || [], {
        response: resp.data,
      });
    }

    await pushNewKeyInData({
      key: "variables",
      pushObj: mysqlVars,
      flowSession,
    });

    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};
    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    await pushNewKeyInData({
      key: "node",
      pushObj: n,
      flowSession,
    });

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.log(err);
    return {};
  }
}

async function processResetSession({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;

    logger.log(`🔄 Resetting session for user: ${message.senderMobile}`);

    // Delete the flow session based on origin
    if (origin === "qr") {
      await query(
        `DELETE FROM flow_session 
         WHERE uid = ? AND origin = ? AND origin_id = ? AND flow_id = ? AND sender_mobile = ? 
         LIMIT 1`,
        [uid, origin, sessionId, element?.flow_id, message.senderMobile],
      );
    } else if (origin?.toLowerCase() === "webhook_automation") {
      await query(
        `DELETE FROM flow_session 
         WHERE uid = ? AND origin = ? AND flow_id = ? AND sender_mobile = ? 
         LIMIT 1`,
        [uid, origin, element?.flow_id, message.senderMobile],
      );
    } else if (origin?.toLowerCase() === "instagram_comment") {
      await query(
        `DELETE FROM flow_session 
     WHERE uid = ? AND origin = ? AND origin_id = ? AND flow_id = ? AND sender_mobile = ? 
     LIMIT 1`,
        [uid, origin, sessionId, element?.flow_id, message.senderMobile],
      );
    } else if (origin?.toLowerCase() === "instagram") {
      await query(
        `DELETE FROM flow_session 
         WHERE uid = ? AND origin = ? AND origin_id = ? AND flow_id = ? AND sender_mobile = ? 
         LIMIT 1`,
        [uid, origin, sessionId, element?.flow_id, message.senderMobile],
      );
    } else if (origin?.toLowerCase() === "telegram") {
      await query(
        `DELETE FROM flow_session 
         WHERE uid = ? AND origin = ? AND origin_id = ? AND flow_id = ? AND sender_mobile = ? 
         LIMIT 1`,
        [uid, origin, sessionId, element?.flow_id, message.senderMobile],
      );
    } else {
      // Default Meta
      await query(
        `DELETE FROM flow_session 
         WHERE uid = ? AND origin = ? AND origin_id = ? AND flow_id = ? AND sender_mobile = ? 
         LIMIT 1`,
        [uid, "meta", "META", element?.flow_id, message.senderMobile],
      );
    }

    logger.log(`✅ Session reset completed for ${message.senderMobile}`);

    // Find next node after reset
    const e = edges.find((e) => e.source === node.id);
    if (!e) return { moveToNextNode: false };

    const n = nodes.find((n) => n.id === e.target);
    if (!n) return { moveToNextNode: false };

    // Create fresh session starting from initial node
    const initialFlow = nodes.find((n) => n.id === "initialNode");
    const getEdge = edges.find((e) => e.source === initialFlow?.id);
    const getNode = nodes.find((n) => n.id === getEdge?.target);

    if (getNode) {
      const sessionData = JSON.stringify({
        variables: {
          senderMobile: message.senderMobile,
          senderName: message.senderName,
          senderMessage: incomingTextOld,
        },
        node: getNode,
      });

      await query(
        `INSERT INTO flow_session (uid, origin, origin_id, flow_id, sender_mobile, data) 
         VALUES (?,?,?,?,?,?)`,
        [
          uid,
          origin,
          sessionId,
          element?.flow_id,
          message.senderMobile,
          sessionData,
        ],
      );

      logger.log(`✅ New fresh session created for ${message.senderMobile}`);
    }

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.error("❌ Error in processResetSession:", err);
    return { moveToNextNode: false };
  }
}

async function processSetChatLabel({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const { labelsToAdd = [], labelsToRemove = [] } = node.data;

    // ── Fetch current chat_label from beta_chats ──
    const [chat] = await query(
      `SELECT chat_label FROM beta_chats WHERE chat_id = ? AND uid = ? LIMIT 1`,
      [chatId, uid],
    );

    let currentLabels = [];
    if (chat?.chat_label) {
      try {
        const parsed = JSON.parse(chat.chat_label);
        currentLabels = Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        currentLabels = [];
      }
    }

    // ── Remove labels ──
    if (labelsToRemove.length > 0) {
      const removeIds = labelsToRemove.map((l) => l.id);
      currentLabels = currentLabels.filter((l) => !removeIds.includes(l.id));
    }

    // ── Add labels (skip duplicates) ──
    if (labelsToAdd.length > 0) {
      for (const lbl of labelsToAdd) {
        if (!currentLabels.some((l) => l.id === lbl.id)) {
          currentLabels.push(lbl);
        }
      }
    }

    // ── Persist ──
    await query(
      `UPDATE beta_chats SET chat_label = ? WHERE chat_id = ? AND uid = ? LIMIT 1`,
      [JSON.stringify(currentLabels), chatId, uid],
    );

    // ── Advance to next node ──
    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};
    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    const newData = { ...flowSession?.data, node: n };
    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.error("❌ Error in processSetChatLabel:", err);
    return {};
  }
}

/**
 * Sends a Meta WhatsApp approved template message.
 * Handles STANDARD, CAROUSEL, and CATALOG template types.
 */
async function processSendWaTemplate({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const {
      template,
      variableMap = {},
      headerMediaHash,
      // NEW: carousel cards and catalog config from node data
      carouselCards = [],
      catalogThumbnailId = "",
    } = node.data;

    if (!template?.name || !template?.language) {
      logger.error("❌ SEND_WA_TEMPLATE: Missing template name or language");
      return { moveToNextNode: node?.data?.moveToNextNode || false };
    }

    // ── resolve variable values (support {{{varName}}} syntax) ──────────────
    const resolvedVars = {};
    Object.entries(variableMap).forEach(([key, val]) => {
      resolvedVars[key] = replaceVariables(val, variablesObj);
    });

    // ── detect template type ─────────────────────────────────────────────────
    const componentTypes = (template.components || []).map((c) =>
      c.type?.toUpperCase(),
    );
    const isCarousel = componentTypes.includes("CAROUSEL");
    const isCatalog = (() => {
      const buttonsComp = (template.components || []).find(
        (c) => c.type === "BUTTONS",
      );
      return (
        !isCarousel && buttonsComp?.buttons?.some((b) => b.type === "CATALOG")
      );
    })();

    // ── get Meta API credentials ─────────────────────────────────────────────
    const [api] = await query(`SELECT * FROM meta_api WHERE uid = ? LIMIT 1`, [
      uid,
    ]);

    if (!api?.access_token || !api?.business_phone_number_id) {
      logger.error("❌ SEND_WA_TEMPLATE: Meta API credentials not found");
      return { moveToNextNode: node?.data?.moveToNextNode || false };
    }

    const waToken = api.access_token;
    const waNumId = api.business_phone_number_id;
    const apiVersion = "v18.0";

    // ── helper: upload media URL to Meta ────────────────────────────────────
    const uploadMediaToMetaLocal = async (mediaUrl) => {
      try {
        if (!isAllowedUrl(mediaUrl)) {
          logger.error("SSRF blocked in uploadMediaToMetaLocal:", mediaUrl);
          return { link: mediaUrl }; // graceful fallback
        }

        const mediaResponse = await fetch(mediaUrl);

        if (!mediaResponse.ok) return { link: mediaUrl }; // fallback

        const mediaBuffer = await mediaResponse.buffer();
        const contentType =
          mediaResponse.headers.get("content-type") ||
          "application/octet-stream";
        const urlParts = mediaUrl.split("/");
        const filename = urlParts[urlParts.length - 1] || "media.jpg";

        const form = new FormData();
        form.append("file", mediaBuffer, { contentType, filename });
        form.append("messaging_product", "whatsapp");

        const uploadRes = await fetch(
          `https://graph.facebook.com/${apiVersion}/${waNumId}/media`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${waToken}`,
              ...form.getHeaders(),
            },
            body: form,
          },
        );
        const uploadResult = await uploadRes.json();
        return uploadResult.id ? { id: uploadResult.id } : { link: mediaUrl };
      } catch (err) {
        logger.error("Media upload error:", err.message);
        return { link: mediaUrl };
      }
    };

    // ── helper: send raw payload to Meta ────────────────────────────────────
    const sendToMeta = async (payload) => {
      const url = `https://graph.facebook.com/${apiVersion}/${waNumId}/messages`;
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${waToken}`,
        },
        body: JSON.stringify(payload),
      });
      return response.json();
    };

    let sendResult = null;

    // ════════════════════════════════════════════════════════════════════════
    // CAROUSEL
    // ════════════════════════════════════════════════════════════════════════
    if (isCarousel) {
      const carouselComp = (template.components || []).find(
        (c) => c.type === "CAROUSEL",
      );

      // Build global body component (if template has top-level body vars)
      const components = [];
      const globalBodyComp = (template.components || []).find(
        (c) => c.type === "BODY",
      );
      if (globalBodyComp?.text) {
        const globalBodyVars = (
          globalBodyComp.text.match(/{{\d+}}/g) || []
        ).map((m) => m.replace(/[{}]/g, ""));
        if (globalBodyVars.length > 0) {
          components.push({
            type: "body",
            parameters: globalBodyVars.map((k) => ({
              type: "text",
              text: resolvedVars[`global_body_${k}`] || resolvedVars[k] || "",
            })),
          });
        }
      }

      // Build per-card components
      const builtCards = await Promise.all(
        (carouselComp?.cards || []).map(async (cardDef, cardIndex) => {
          const cardState = carouselCards[cardIndex] || {};
          const cardComponents = [];

          // Card header (image)
          const cardHeader = cardDef.components?.find(
            (c) => c.type === "HEADER",
          );
          if (cardHeader?.format === "IMAGE" && cardState.imageUrl) {
            const mediaParam = await uploadMediaToMetaLocal(cardState.imageUrl);
            cardComponents.push({
              type: "header",
              parameters: [{ type: "image", image: mediaParam }],
            });
          }

          // Card body variables
          const cardBody = cardDef.components?.find((c) => c.type === "BODY");
          if (cardBody?.text) {
            const cardBodyVars = (cardBody.text.match(/{{\d+}}/g) || []).map(
              (m) => m.replace(/[{}]/g, ""),
            );
            if (cardBodyVars.length > 0) {
              const bodyVals = cardState.bodyVariables || [];
              cardComponents.push({
                type: "body",
                parameters: cardBodyVars.map((_, i) => ({
                  type: "text",
                  text: replaceVariables(bodyVals[i] || "", variablesObj),
                })),
              });
            }
          }

          // Card button URL variables
          const cardButtons = cardDef.components?.find(
            (c) => c.type === "BUTTONS",
          );
          if (cardButtons?.buttons) {
            (cardState.buttonVariables || []).forEach((bv) => {
              cardComponents.push({
                type: "button",
                sub_type: "url",
                index: String(bv.index ?? 0),
                parameters: [
                  {
                    type: "text",
                    text: replaceVariables(bv.value || "", variablesObj),
                  },
                ],
              });
            });
          }

          return { card_index: cardIndex, components: cardComponents };
        }),
      );

      components.push({ type: "carousel", cards: builtCards });

      const payload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: message.senderMobile?.replace("+", ""),
        type: "template",
        template: {
          name: template.name,
          language: { code: template.language },
          components,
        },
      };

      sendResult = await sendToMeta(payload);
    }

    // ════════════════════════════════════════════════════════════════════════
    // CATALOG
    // ════════════════════════════════════════════════════════════════════════
    else if (isCatalog) {
      const components = [];

      // Body variables
      const bodyComp = (template.components || []).find(
        (c) => c.type === "BODY",
      );
      if (bodyComp?.text) {
        const bodyVars = (bodyComp.text.match(/{{\d+}}/g) || []).map((m) =>
          m.replace(/[{}]/g, ""),
        );
        if (bodyVars.length > 0) {
          components.push({
            type: "body",
            parameters: bodyVars.map((k) => ({
              type: "text",
              text: resolvedVars[k] || "",
            })),
          });
        }
      }

      // Catalog button — always required
      const thumbnailId =
        replaceVariables(catalogThumbnailId, variablesObj) ||
        resolvedVars["catalog_thumbnail"] ||
        null;

      components.push({
        type: "button",
        sub_type: "CATALOG",
        index: "0",
        parameters: [
          {
            type: "action",
            action: thumbnailId
              ? { thumbnail_product_retailer_id: thumbnailId }
              : {},
          },
        ],
      });

      const payload = {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: message.senderMobile?.replace("+", ""),
        type: "template",
        template: {
          name: template.name,
          language: { code: template.language },
          components,
        },
      };

      sendResult = await sendToMeta(payload);
    }

    // ════════════════════════════════════════════════════════════════════════
    // STANDARD (existing logic — unchanged)
    // ════════════════════════════════════════════════════════════════════════
    else {
      const components = [];

      for (const comp of template.components || []) {
        // HEADER
        if (comp.type === "HEADER") {
          if (comp.format === "TEXT" && comp.text) {
            const headerVars = (comp.text.match(/{{\d+}}/g) || []).map((m) =>
              m.replace(/[{}]/g, ""),
            );
            if (headerVars.length > 0) {
              components.push({
                type: "header",
                parameters: headerVars.map((k) => ({
                  type: "text",
                  text: resolvedVars[k] || "",
                })),
              });
            }
          } else if (
            ["IMAGE", "VIDEO", "DOCUMENT", "AUDIO"].includes(comp.format)
          ) {
            const typeKey = comp.format.toLowerCase();
            const mediaUrl = resolvedVars["header_media"] || "";
            let mediaParam = null;

            if (mediaUrl) {
              try {
                logger.log(
                  `📤 Uploading ${comp.format} to Meta for template header...`,
                );
                mediaParam = await uploadMediaToMetaLocal(mediaUrl);
              } catch (uploadErr) {
                logger.error(
                  "❌ Error uploading template header media:",
                  uploadErr,
                );
                mediaParam = { link: mediaUrl };
              }
            } else if (headerMediaHash) {
              mediaParam = { id: headerMediaHash };
            }

            if (mediaParam) {
              if (comp.format === "DOCUMENT") {
                mediaParam.filename =
                  resolvedVars["header_media_filename"] || "document";
              }
              components.push({
                type: "header",
                parameters: [{ type: typeKey, [typeKey]: mediaParam }],
              });
            }
          }
        }

        // BODY
        if (comp.type === "BODY" && comp.text) {
          const bodyVars = (comp.text.match(/{{\d+}}/g) || []).map((m) =>
            m.replace(/[{}]/g, ""),
          );
          if (bodyVars.length > 0) {
            components.push({
              type: "body",
              parameters: bodyVars.map((k) => ({
                type: "text",
                text: resolvedVars[k] || "",
              })),
            });
          }
        }

        // BUTTONS
        if (comp.type === "BUTTONS") {
          (comp.buttons || []).forEach((btn, btnIndex) => {
            if (btn.type === "URL" && btn.url?.includes("{{1}}")) {
              const urlVar = resolvedVars["button_url"] || "";
              if (urlVar) {
                components.push({
                  type: "button",
                  sub_type: "url",
                  index: String(btnIndex),
                  parameters: [{ type: "text", text: urlVar }],
                });
              }
            }
          });
        }
      }

      const templateMsgObj = {
        type: "template",
        template: {
          name: template.name,
          language: { code: template.language },
          components: components.length > 0 ? components : undefined,
        },
      };

      if (origin === "qr" || origin === "telegram") {
        logger.warn(
          "⚠️ SEND_WA_TEMPLATE: Templates only supported on Meta origin. Skipping.",
        );
      } else {
        const { sendMetaMsg } = require("../helper/socket/function");
        const send = await sendMetaMsg({
          msgObj: templateMsgObj,
          to: message.senderMobile,
          uid,
        });
        sendResult = send?.id ? { messages: [{ id: send.id }] } : null;
      }
    }

    // ── extract message ID from result ───────────────────────────────────────
    let sendMsgId = null;
    if (isCarousel || isCatalog) {
      if (sendResult?.messages?.[0]?.id) {
        sendMsgId = sendResult.messages[0].id;
      } else if (sendResult?.error) {
        logger.error(
          `❌ SEND_WA_TEMPLATE (${isCarousel ? "CAROUSEL" : "CATALOG"}) error:`,
          sendResult.error,
        );
      }
    } else {
      sendMsgId =
        typeof sendResult === "string"
          ? sendResult
          : sendResult?.messages?.[0]?.id || null;
    }

    // ── save to conversation ─────────────────────────────────────────────────
    if (sendMsgId) {
      const userTimezone = getCurrentTimestampInTimeZone(
        user?.timezone || "Asia/Kolkata",
      );

      const templateMsgContext = {
        type: "template",
        template: {
          name: template.name,
          language: { code: template.language },
          templateType: isCarousel
            ? "CAROUSEL"
            : isCatalog
              ? "CATALOG"
              : "STANDARD",
        },
      };

      const messageData = {
        type: "template",
        metaChatId: sendMsgId,
        msgContext: templateMsgContext,
        reaction: "",
        timestamp: parseInt(userTimezone) + 1,
        senderName: message.senderName,
        senderMobile: message.senderMobile,
        star: 0,
        route: "OUTGOING",
        context: null,
        origin,
        sentBy: "bot",
      };

      await saveMessageToConversation({
        uid,
        chatId,
        messageData,
        sentBy: "bot",
      });

      await query(
        `UPDATE beta_chats SET last_message = ? WHERE chat_id = ? AND uid = ?`,
        [JSON.stringify(messageData), chatId, uid],
      );
    }

    // ── advance to next node ─────────────────────────────────────────────────
    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};
    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    const newData = { ...flowSession?.data, node: n };
    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.error("❌ Error in processSendWaTemplate:", err);
    return {};
  }
}

function getNestedValue(path, obj) {
  if (
    typeof path !== "string" ||
    !path ||
    typeof obj !== "object" ||
    obj === null
  ) {
    return null;
  }

  // Remove {{ }}, {{{ }}}, spaces
  path = path.replace(/^\{\{\{?|\}?\}\}$/g, "").trim();

  return path.split(".").reduce((acc, key) => {
    if (acc === null || acc === undefined) return null;

    // handle numeric array index
    if (Array.isArray(acc) && !isNaN(key)) {
      return acc[Number(key)] ?? null;
    }

    if (typeof acc === "object" && key in acc) {
      return acc[key];
    }

    return null;
  }, obj);
}

async function processSendWaForm({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const {
      waForm,
      headerText = "",
      bodyText = "Please fill out the form below.",
      footerText = "Powered by WhatsApp Flows",
      ctaText = "Open Form",
    } = node.data;

    if (!waForm?.flow_id) {
      logger.error("❌ SEND_WA_FORM: No form selected");
      return { moveToNextNode: node?.data?.moveToNextNode || true };
    }

    // ── resolve variables ─────────────────────────────────────────────────
    const resolvedHeader = replaceVariables(headerText, variablesObj);
    const resolvedBody = replaceVariables(bodyText, variablesObj);
    const resolvedFooter = replaceVariables(footerText, variablesObj);
    const resolvedCta = replaceVariables(ctaText, variablesObj);

    // ── get Meta API credentials ──────────────────────────────────────────
    const [api] = await query(`SELECT * FROM meta_api WHERE uid = ? LIMIT 1`, [
      uid,
    ]);

    if (!api?.access_token || !api?.business_phone_number_id) {
      logger.error("❌ SEND_WA_FORM: Meta API credentials not found");
      return { moveToNextNode: node?.data?.moveToNextNode || true };
    }

    const waToken = api.access_token;
    const waNumId = api.business_phone_number_id;
    const API_VERSION = "v20.0";

    // ── fetch the actual first screen ID from Meta ────────────────────────
    let firstScreenId = null;
    try {
      const flowRes = await fetch(
        `https://graph.facebook.com/${API_VERSION}/${waForm.flow_id}?fields=id,name,json_version,status&access_token=${waToken}`,
      );
      const flowData = await flowRes.json();

      // fetch the flow assets to get the JSON with screen IDs
      const assetsRes = await fetch(
        `https://graph.facebook.com/${API_VERSION}/${waForm.flow_id}/assets?access_token=${waToken}`,
      );
      const assetsData = await assetsRes.json();

      // find the flow.json asset
      const flowJsonAsset = assetsData?.data?.find(
        (a) => a.name === "flow.json",
      );

      if (flowJsonAsset?.download_url) {
        const jsonRes = await fetch(flowJsonAsset.download_url);
        const flowJson = await jsonRes.json();
        // first screen in the screens array
        firstScreenId = flowJson?.screens?.[0]?.id || null;
      }
    } catch (err) {
      logger.warn(
        "⚠️ Could not fetch flow screens, will omit screen ID:",
        err.message,
      );
    }

    // ── build payload ─────────────────────────────────────────────────────
    const flowParameters = {
      flow_message_version: "3",
      flow_token: `FLOW_TOKEN_${Date.now()}`,
      flow_id: waForm.flow_id,
      flow_cta: resolvedCta || "Open Form",
      flow_action: "navigate",
    };

    // only add flow_action_payload if we successfully resolved the screen ID
    if (firstScreenId) {
      flowParameters.flow_action_payload = {
        screen: firstScreenId,
      };
    }

    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: message.senderMobile?.replace("+", ""),
      type: "interactive",
      interactive: {
        type: "flow",
        header: {
          type: "text",
          text: resolvedHeader || waForm.name,
        },
        body: {
          text: resolvedBody,
        },
        footer: {
          text: resolvedFooter,
        },
        action: {
          name: "flow",
          parameters: flowParameters,
        },
      },
    };

    // ── send ──────────────────────────────────────────────────────────────
    const url = `https://graph.facebook.com/${API_VERSION}/${waNumId}/messages`;
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${waToken}`,
      },
      body: JSON.stringify(payload),
    });

    const result = await response.json();

    if (result?.error) {
      logger.error("❌ SEND_WA_FORM Meta error:", result.error);
    }

    const sendMsgId = result?.messages?.[0]?.id || null;

    // ── save to conversation ──────────────────────────────────────────────
    if (sendMsgId) {
      const {
        getCurrentTimestampInTimeZone,
        saveMessageToConversation,
      } = require("../functions/function");

      const userTimezone = getCurrentTimestampInTimeZone(
        user?.timezone || "Asia/Kolkata",
      );

      const messageData = {
        type: "interactive",
        metaChatId: sendMsgId,
        msgContext: {
          type: "interactive",
          interactive: {
            type: "flow",
            body: { text: resolvedBody },
            action: {
              name: "flow",
              parameters: { flow_id: waForm.flow_id },
            },
          },
        },
        reaction: "",
        timestamp: parseInt(userTimezone) + 1,
        senderName: message.senderName,
        senderMobile: message.senderMobile,
        star: 0,
        route: "OUTGOING",
        context: null,
        origin,
        sentBy: "bot",
      };

      await saveMessageToConversation({
        uid,
        chatId,
        messageData,
        sentBy: "bot",
      });

      await query(
        `UPDATE beta_chats SET last_message = ? WHERE chat_id = ? AND uid = ?`,
        [JSON.stringify(messageData), chatId, uid],
      );
    }

    // ── advance to next node ──────────────────────────────────────────────
    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};
    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    const newData = { ...flowSession?.data, node: n };
    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    return { moveToNextNode: node?.data?.moveToNextNode || true };
  } catch (err) {
    logger.error("❌ Error in processSendWaForm:", err);
    return {};
  }
}

async function processPhonebookManager({
  chatId,
  message,
  node,
  origin,
  sessionId,
  user,
  nodes,
  edges,
  flowSession,
  element,
  variablesObj,
  incomingText: incomingTextOld,
}) {
  try {
    const { uid } = user;
    const {
      action, // "add" | "remove"
      removeFromAll, // boolean
      phonebook, // { id, name }
      mobile,
      name,
      var1,
      var2,
      var3,
      var4,
      var5,
    } = node.data;

    const resolvedMobile = replaceVariables(
      mobile || "{{{senderMobile}}}",
      variablesObj,
    );
    const resolvedName = replaceVariables(name || "", variablesObj);
    const resolvedVar1 = replaceVariables(var1 || "", variablesObj);
    const resolvedVar2 = replaceVariables(var2 || "", variablesObj);
    const resolvedVar3 = replaceVariables(var3 || "", variablesObj);
    const resolvedVar4 = replaceVariables(var4 || "", variablesObj);
    const resolvedVar5 = replaceVariables(var5 || "", variablesObj);

    if (!resolvedMobile) {
      logger.warn("processPhonebookManager: no mobile resolved, skipping");
    } else if (action === "add") {
      if (!phonebook?.id) {
        logger.warn("processPhonebookManager: no phonebook selected for add");
      } else {
        // Check if contact already exists in this phonebook
        const existing = await query(
          `SELECT id FROM contact 
           WHERE uid = ? AND phonebook_id = ? AND mobile = ? LIMIT 1`,
          [uid, phonebook.id, resolvedMobile],
        );

        if (existing.length > 0) {
          // Update — don't duplicate
          await query(
            `UPDATE contact 
             SET name = ?, var1 = ?, var2 = ?, var3 = ?, var4 = ?, var5 = ?
             WHERE uid = ? AND phonebook_id = ? AND mobile = ?`,
            [
              resolvedName,
              resolvedVar1,
              resolvedVar2,
              resolvedVar3,
              resolvedVar4,
              resolvedVar5,
              uid,
              phonebook.id,
              resolvedMobile,
            ],
          );
          logger.log(
            `✅ PhonebookManager: updated ${resolvedMobile} in "${phonebook.name}"`,
          );
        } else {
          // Insert fresh — same columns your existing routes use
          await query(
            `INSERT INTO contact 
             (uid, phonebook_id, phonebook_name, name, mobile, var1, var2, var3, var4, var5)
             VALUES (?,?,?,?,?,?,?,?,?,?)`,
            [
              uid,
              phonebook.id,
              phonebook.name,
              resolvedName,
              resolvedMobile,
              resolvedVar1,
              resolvedVar2,
              resolvedVar3,
              resolvedVar4,
              resolvedVar5,
            ],
          );
          logger.log(
            `✅ PhonebookManager: added ${resolvedMobile} to "${phonebook.name}"`,
          );
        }
      }
    } else if (action === "remove") {
      if (removeFromAll) {
        // Same table, same uid check — just no phonebook_id filter
        await query(`DELETE FROM contact WHERE uid = ? AND mobile = ?`, [
          uid,
          resolvedMobile,
        ]);
        logger.log(
          `✅ PhonebookManager: removed ${resolvedMobile} from ALL phonebooks`,
        );
      } else if (phonebook?.id) {
        await query(
          `DELETE FROM contact WHERE uid = ? AND phonebook_id = ? AND mobile = ?`,
          [uid, phonebook.id, resolvedMobile],
        );
        logger.log(
          `✅ PhonebookManager: removed ${resolvedMobile} from "${phonebook.name}"`,
        );
      } else {
        logger.warn(
          "processPhonebookManager: no phonebook selected for remove",
        );
      }
    }

    // Advance to next node — identical pattern to every other processor
    const e = edges.find((e) => e.source === node.id);
    if (!e) return {};
    const n = nodes.find((n) => n.id === e.target);
    if (!n) return {};

    const newData = { ...flowSession?.data, node: n };
    await query(
      `UPDATE flow_session SET data = ? WHERE flow_id = ? AND uid = ? AND sender_mobile = ?`,
      [JSON.stringify(newData), element?.flow_id, uid, message?.senderMobile],
    );

    return { moveToNextNode: node?.data?.moveToNextNode || false };
  } catch (err) {
    logger.error("❌ Error in processPhonebookManager:", err);
    return {};
  }
}

module.exports = {
  extractBodyText,
  getActiveFlows,
  getFlowSession,
  processSendMessage,
  replaceVariables,
  processCondition,
  processResponseSaver,
  processDisableAutoReply,
  checkIfChatDisabled,
  processMakeRequest,
  processDelay,
  processSpreadSheet,
  processSendEmail,
  processAgentTransfer,
  processAiTransfer,
  processResetSession,
  processMysqlQuery,
  getNestedValue,
  sendMetaMsgWithMediaUpload,
  processSendWaTemplate,
  processSetChatLabel,
  processSendWaForm,
  processPhonebookManager,
  processGoogleService,
};
