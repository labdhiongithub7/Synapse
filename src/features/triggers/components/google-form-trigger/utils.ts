export const GOOGLE_FORM_SECRET_PLACEHOLDER =
  "REPLACE_WITH_YOUR_GOOGLE_FORM_WEBHOOK_SECRET";

export const generateGoogleFormScript = (webhookUrl: string) => {
  return `
function onFormSubmit(e) {
  var url = "${webhookUrl}";
  var responses = e.namedValues;

  var payload = {
    googleForm: {
      respondentEmail: e.respondentEmail || "",
      responses: responses
    }
  };

  var options = {
    "method": "post",
    "contentType": "application/json",
    "headers": {
      "x-webhook-secret": "${GOOGLE_FORM_SECRET_PLACEHOLDER}"
    },
    "payload": JSON.stringify(payload),
    "muteHttpExceptions": true
  };

  var response = UrlFetchApp.fetch(url, options);
  Logger.log(response.getResponseCode() + " " + response.getContentText());
}
`;
};
