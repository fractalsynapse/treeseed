<#import "product-page.ftl" as theme>
<#import "field.ftl" as field>
<#import "buttons.ftl" as buttons>
<#import "password-commons.ftl" as passwords>
<#import "password-validation.ftl" as validator>

<#assign first = message?has_content && message.summary == msg("updatePasswordMessage")>
<#assign reset = message?has_content && message.summary == msg("resetPasswordMessage")>
<#assign heading = first?then("Set your " + theme.productName + " password", "Choose a new password")>
<#assign intro = first?then("Finish setting up your " + theme.organization + " account.", "Set a new password for your " + theme.productName + " account.")>
<@theme.page title=heading intro=intro displayMessage=!first && !reset && !messagesPerField.existsError("password", "password-confirm")>
  <form id="kc-passwd-update-form" class="${properties.kcFormClass!}" action="${url.loginAction}" method="post" novalidate="novalidate">
    <@field.password name="password-new" label=msg("passwordNew") fieldName="password" autocomplete="new-password"
      autofocus=messagesPerField.existsError("password") />
    <@field.password name="password-confirm" label="Confirm new password" autocomplete="new-password" />
    <#if !first && !reset>
      <details class="${theme.cssPrefix}-session-options">
        <summary>Session options</summary>
        <@passwords.logoutOtherSessions />
      </details>
    </#if>
    <@buttons.actionGroup horizontal=isAppInitiatedAction??>
      <@buttons.button id="kc-submit" name="login" label=theme.cssPrefix + "SavePassword" />
      <#if isAppInitiatedAction??>
        <@buttons.button id="kc-cancel" name="cancel-aia" label="doCancel" type="secondary" />
      </#if>
    </@buttons.actionGroup>
  </form>
  <@validator.templates />
  <@validator.script field="password-new" />
</@theme.page>
