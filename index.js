const fs = require("fs");
const pdfParse = require("pdf-parse");
const axios = require("axios");
const dotenv = require("dotenv");
const jsesc = require("jsesc");

dotenv.config();

const sanitize = (str) => (str ? jsesc(str) : "");
const sanitizeNotes = (str) => (str ? jsesc(str.replace(/\s+/g, " ").trim().slice(0, 1000)) : "N/A");

async function readPdf(filePath) {
  try {
    const dataBuffer = fs.readFileSync(filePath);
    const pdfData = await pdfParse(dataBuffer);
    return pdfData.text;
  } catch (err) {
    throw new Error("Failed to read PDF: " + err.message);
  }
}

function extractData(text) {
  const data = {};

  const woMatch = text.match(/WO[#:\s]+(\d{4,})/i) || text.match(/Work\s*Order[:\s]+(\d{4,})/i);
  data.workOrder = woMatch ? sanitize(woMatch[1]) : "N/A";

  const poMatch = text.match(/P\.?O\.?\s*#?:?\s*(\d{4,})/i) || text.match(/Purchase\s*Order[:\s]+(\d{4,})/i);
  data.poNumber = poMatch ? sanitize(poMatch[1]) : "N/A";

  const vendorMatch = text.match(/Vendor[:\s]+([A-Za-z0-9\s]+)/i);
  data.vendor = vendorMatch ? sanitize(vendorMatch[1]) : "N/A";

  const projectMatch = text.match(/(Oneway\s+[A-Za-z0-9\s\-]+,\s*[A-Z]{2}\s*\d{5})/i);
  data.projectName = projectMatch ? sanitize(projectMatch[1]) : "Unknown Project/Location";

  let notesMatch = text.match(/Remarks[:\s]*([\s\S]{0,1000})/i);
  if (!notesMatch) {
    notesMatch = text.match(/Instructions[:\s]*([\s\S]{0,1500})/i);
  }
  if (!notesMatch) {
    notesMatch = text.match(/Notes[:\s]*([\s\S]{0,1000})/i);
  }
  if (!notesMatch) {
    notesMatch = text.match(/(?:Instructions|Remarks|Notes)[:\s]*([^\n\r]{0,2000})/i);
  }

  data.notes = notesMatch ? sanitizeNotes(notesMatch[1]) : "N/A";

  const allUSStates = ["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", 
                       "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD", 
                       "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", 
                       "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", 
                       "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"];
  
  const stateMatch = text.match(new RegExp(`\\b(${allUSStates.join('|')})\\b`, 'i'));
  data.state = stateMatch ? stateMatch[1].toUpperCase() : "N/A";

  return data;
}

async function sendToMonday(data) {
  console.log('Sending extracted data:', data);

  const columnValues = {
    "numeric_mkwrm5mx": data.poNumber,
    "numeric_mkwrgfgb": data.workOrder,
    "dropdown_mkwr3hgh": data.state === "N/A" ? null : { labels: [data.state] },
    "multiple_person_mkwrxf4v": "shahmir.siddiqui.b@gmail.com",
    "text_mkwrnz38": data.vendor || "N/A",
    "long_text_mkwrj9f6": { text: data.notes }
  };

  const columnValuesStr = JSON.stringify(columnValues);

  const query = `
    mutation {
      create_item(
        board_id: ${process.env.MONDAY_BOARD_ID},
        item_name: "${data.projectName.replace(/"/g, '\\"')}",
        column_values: "${columnValuesStr.replace(/"/g, '\\"')}"
      ) {
        id
      }
    }
  `;

  try {
    const response = await axios.post(
      "https://api.monday.com/v2",
      { query },
      {
        headers: {
          Authorization: process.env.MONDAY_API_KEY,
          "Content-Type": "application/json",
        },
      }
    );

    console.log("Full Monday API response:\n", JSON.stringify(response.data, null, 2));

    const createdItem = response.data?.data?.create_item;
    if (createdItem?.id) {
      console.log(`Created item on Monday.com: ${createdItem.id}`);
    } else {
      console.error("Item was not created. Error details:", response.data.errors);
    }

  } catch (err) {
    console.error("Failed to send to Monday.com:", err.response?.data || err.message);
  }
}

(async function () {
  try {
    const folder = "./pdfs";
    const files = fs.readdirSync(folder).filter((f) => f.endsWith(".pdf"));

    if (files.length === 0) {
      console.error("No PDF files found in ./pdfs folder.");
      return;
    }

    for (const file of files) {
      console.log(`Processing ${file}...`);
      const text = await readPdf(`${folder}/${file}`);
      const data = extractData(text);
      console.log("Extracted Data:", data);
      await sendToMonday(data);
    }
  } catch (err) {
    console.error("Error:", err.message);
  }
})();