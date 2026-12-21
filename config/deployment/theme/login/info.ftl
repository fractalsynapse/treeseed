<#import "product-page.ftl" as theme>
<#assign accountUpdated = theme.useProductRecovery && message.type == "success"
  && (message.summary == msg("accountUpdatedMessage") || message.summary == msg("accountPasswordUpdatedMessage"))>
<#assign heading = (messageHeader??)?then(msg(messageHeader!''), message.summary)>
<@theme.page title=heading displayMessage=false>
  <div id="kc-info-message">
    <p>${message.summary}<#if requiredActions??><#list requiredActions> <#items as action><strong>${msg("requiredAction." + action)}</strong><#sep>, </#items></#list></#if></p>
    <#if !skipLink??>
      <#if pageRedirectUri?has_content>
        <@theme.action href=pageRedirectUri label=msg("backToApplication") />
      <#elseif actionUri?has_content>
        <@theme.action href=actionUri label=msg("proceedWithAction") />
      <#elseif (client.baseUrl)?has_content>
        <@theme.action href=client.baseUrl label=msg("backToApplication") />
      <#elseif accountUpdated>
        <@theme.action href=theme.signIn label="Return to " + theme.productName + " sign-in" />
      </#if>
    </#if>
  </div>
</@theme.page>
