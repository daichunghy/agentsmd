/** Remove // and block comments outside strings (Gemini CLI settings allow them). */
export function stripJsonComments(text: string): string {
  return text.replace(
    /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (_match, str: string | undefined) => str ?? "",
  );
}
