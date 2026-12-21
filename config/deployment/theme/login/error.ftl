<#import "product-page.ftl" as theme>
<#assign expired = theme.useProductRecovery && message?has_content && message.summary == msg("expiredActionTokenNoSessionMessage")>
<#if expired>
  <@theme.expiredResetPage resetUrl=theme.freshReset />
<#else>
  <@theme.page title=msg("errorTitle") displayMessage=false>
    <div id="kc-error-message">
      <p role="alert">${kcSanitize(message.summary)?no_esc}</p>
      <#if traceId??>
        <p id="traceId">${msg("traceIdSupportMessage", traceId)}</p>
      </#if>
      <#if !skipLink?? && (client.baseUrl)?has_content>
        <a id="backToApplication" href="${client.baseUrl}">${msg("backToApplication")}</a>
      </#if>
    </div>
  </@theme.page>
</#if>
