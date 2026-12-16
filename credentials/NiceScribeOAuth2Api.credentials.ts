import type { ICredentialType, Icon, INodeProperties } from 'n8n-workflow';

export class NiceScribeOAuth2Api implements ICredentialType {
	name = 'niceScribeOAuth2Api';

	extends = ['oAuth2Api'];

	displayName = 'NiceScribe OAuth2 API';

	icon: Icon = {
		light: 'file:../nodes/NiceScribe/nicescribe.svg',
		dark: 'file:../nodes/NiceScribe/nicescribe.dark.svg',
	};

	documentationUrl = 'https://nicescribe.com/docs/n8n';

	properties: INodeProperties[] = [
		{
			displayName: 'Grant Type',
			name: 'grantType',
			type: 'hidden',
			default: 'pkce',
		},
		{
			displayName: 'Authorization URL',
			name: 'authUrl',
			type: 'hidden',
			default: 'https://nicescribe.com/api/auth/oauth2/authorize',
			required: true,
		},
		{
			displayName: 'Access Token URL',
			name: 'accessTokenUrl',
			type: 'hidden',
			default: 'https://nicescribe.com/api/auth/oauth2/token',
			required: true,
		},
		{
			displayName: 'Client ID',
			name: 'clientId',
			type: 'hidden',
			default: 'nicescribe-n8n',
			required: true,
		},
		{
			displayName: 'Client Secret',
			name: 'clientSecret',
			type: 'hidden',
			typeOptions: {
				password: true,
			},
			default: '',
		},
		{
			displayName: 'Scope',
			name: 'scope',
			type: 'hidden',
			default: 'openid profile email offline_access transcripts:read transcripts:create',
		},
		{
			displayName: 'Auth URI Query Parameters',
			name: 'authQueryParameters',
			type: 'hidden',
			default: 'resource=https://nicescribe.com/api/apps',
		},
		{
			displayName: 'Authentication',
			name: 'authentication',
			type: 'hidden',
			default: 'body',
		},
	];
}
