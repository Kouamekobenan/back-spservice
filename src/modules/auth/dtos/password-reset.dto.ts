import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, MinLength } from 'class-validator';

export class ForgotPasswordDto {
  @ApiProperty({ example: 'utilisateur@exemple.com', description: "Email du compte" })
  @IsEmail()
  email!: string;
}

export class ResetPasswordDto {
  @ApiProperty({ description: "Jeton reçu dans le lien de l'email" })
  @IsString()
  @IsNotEmpty()
  token!: string;

  @ApiProperty({ example: 'NouveauMotDePasse123', minLength: 6 })
  @IsString()
  @MinLength(6, { message: 'Le mot de passe doit contenir au moins 6 caractères' })
  newPassword!: string;
}
