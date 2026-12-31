// Course texts of the test set are bundled as plain text (import ... with { type: "text" }).
declare module "*.md" {
  const text: string;
  export default text;
}
