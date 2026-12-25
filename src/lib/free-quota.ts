/** Shared by server and browser. Anonymous users may use the site's text model this many times. */
export const FREE_GENERATE_LIMIT = 10;

/** Backstop per network per day, so clearing cookies does not give unlimited free use. */
export const IP_DAILY_COUNTED_LIMIT = 40;

/** Cheap edits (titles, assistant, inspiration polish) are not metered per user, only capped per network per day. */
export const IP_DAILY_LIGHT_LIMIT = 120;

export const LOGIN_REQUIRED = "login_required";

export function freeLimitMessage() {
  return `免费生成 ${FREE_GENERATE_LIMIT} 次已用完，登录或注册后可继续使用。`;
}
