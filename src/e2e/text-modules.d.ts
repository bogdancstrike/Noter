/** Files the scenario bundle imports as text (`with { type: "text" }`): the desktop entries it checks. */
declare module "*.desktop" {
  const text: string;
  export default text;
}
declare module "*.sh" {
  const text: string;
  export default text;
}
