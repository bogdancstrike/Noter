/** The planner's stylesheet, imported as text (`with { type: "text" }`) and handed to `api.registerStyle`. */
declare module "*.css" {
  const text: string;
  export default text;
}
