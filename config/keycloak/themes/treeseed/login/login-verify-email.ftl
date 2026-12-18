<#import "treeseed-page.ftl" as theme>
<#assign initiated = isAppInitiatedAction??>
<@theme.page title=msg("emailVerifyTitle")>
  <p class="treeseed-intro"><#if verifyEmail??>${msg('emailVerifyInstruction1', verifyEmail)}<#else>${msg('emailVerifyInstruction4', user.email)}</#if></p>
  <#if initiated>
    <form id="kc-verify-email-form" class="${properties.kcFormClass!}" action="${url.loginAction}" method="post">
      <button type="submit" class="pf-v5-c-button pf-m-primary">${msg((verifyEmail??)?then('emailVerifyResend', 'emailVerifySend'))}</button>
      <button type="submit" class="pf-v5-c-button pf-m-secondary" name="cancel-aia" value="true" formnovalidate>${msg('doCancel')}</button>
    </form>
  <#else>
    <p class="treeseed-help">${msg('emailVerifyInstruction2')} <a href="${url.loginAction}">${msg('doClickHere')}</a> ${msg('emailVerifyInstruction3')}</p>
  </#if>
</@theme.page>
